use super::{
    companion_path, temp_files,
    wire::{
        combination_value, id, input_name, optional, parameter_name, parameter_value, Candidate,
        Extension, NamedInputExtension, Parameters, MAX_NAMED_INPUTS, MAX_PARAMETERS,
    },
};
use regex::{Regex, RegexBuilder};
use serde::{Deserialize, Serialize};
use sha2::{Digest, Sha256};
use std::{
    collections::{BTreeMap, BTreeSet},
    ffi::OsString,
    path::{Path, PathBuf},
};

#[derive(Clone, Copy, Debug, Eq, PartialEq)]
pub(super) enum Platform {
    Mac,
    Windows,
}

impl Platform {
    pub(super) fn current() -> Result<Self, String> {
        if cfg!(target_os = "macos") {
            Ok(Self::Mac)
        } else if cfg!(windows) {
            Ok(Self::Windows)
        } else {
            Err("App handoff is available on macOS and Windows.".into())
        }
    }
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Pipeline {
    pub id: String,
    tool: Tool,
    pub tested_versions: Vec<String>,
    pub steps: Vec<Step>,
    #[serde(default, skip_serializing_if = "BTreeMap::is_empty")]
    pub combinations: BTreeMap<String, BTreeMap<String, String>>,
    #[serde(default, skip_serializing_if = "Vec::is_empty")]
    pub parameters: Vec<Parameter>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "optional"
    )]
    pub open: Option<OpenOutput>,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct OpenOutput {
    pub step: String,
    pub json_field: String,
    pub extension: Extension,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct Tool {
    macos: String,
    windows: String,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Step {
    pub id: String,
    args: Vec<String>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "optional"
    )]
    input: Option<StepInput>,
    #[serde(
        default,
        skip_serializing_if = "Option::is_none",
        deserialize_with = "optional"
    )]
    inputs: Option<Vec<NamedInput>>,
    pub timeout_seconds: u64,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct StepInput {
    extension: Extension,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(deny_unknown_fields)]
struct NamedInput {
    name: String,
    extension: NamedInputExtension,
}

#[derive(Clone, Debug, Deserialize, Serialize)]
#[serde(rename_all = "camelCase", deny_unknown_fields)]
pub(super) struct Parameter {
    pub name: String,
    pub label: String,
    pattern: String,
    max_length: usize,
}

impl Parameter {
    fn compile(&self) -> Result<Regex, String> {
        if !parameter_name(&self.name)
            || !(1..=60).contains(&self.label.chars().count())
            || super::dialogs::display_text(&self.label, 60) != self.label
            || !(1..=64).contains(&self.max_length)
            || !self.pattern.starts_with('^')
            || self.pattern.chars().count() > 200
            || !self.pattern.strip_suffix('$').is_some_and(|head| {
                head.bytes().rev().take_while(|byte| *byte == b'\\').count() % 2 == 0
            })
        {
            return Err("A companion parameter needs a safe name, plain label, anchored pattern, and length limit.".into());
        }
        // The SDK validates the same grammar and size bound (plugin-api companionPattern.ts), so a
        // manifest the SDK accepts compiles here with the same meaning, and one it refuses is
        // refused here, before compiling. The compile limits below are only a backstop.
        let pattern = supported_pattern(&self.pattern)?;
        let compile = |pattern: &str| {
            RegexBuilder::new(pattern)
                .size_limit(1024 * 1024)
                .dfa_size_limit(1024 * 1024)
                .build()
                .map_err(|_| "A companion parameter pattern could not be compiled.".to_owned())
        };
        // Reject invalid syntax before wrapping it. An unmatched parenthesis could close the
        // host's group and move an alternative outside the whole-value anchors.
        compile(&pattern)?;
        compile(&format!(r"\A(?:{pattern})\z"))
    }
}

const PATTERN_CHARACTERS: usize = 200;
const PATTERN_COUNT: usize = 1000;
const PATTERN_SIZE: usize = 1000;
const UNSUPPORTED_PATTERN: &str = "A companion parameter pattern is outside the supported grammar: no lookaround, backreferences, named groups, inline flags or class escapes.";
const QUANTIFIED_ASSERTION: &str =
    "A quantified companion parameter group cannot contain a zero-width assertion.";
const SYNTAX_ESCAPES: &[u8] = br"\^$.|?*+()[]{}/";
const META_CHARACTERS: &[u8] = br"\^$.|?*+()[]{}";
const CLASS_REFUSED: &[u8] = br"\[]-^&~";
/// JavaScript's `.` without the `s` flag: any character except a line terminator.
const ANY_CHARACTER: &str = r"[^\n\r\x{2028}\x{2029}]";

/// Checks a companion parameter pattern against the grammar the SDK enforces
/// (`packages/plugin-api/src/companionPattern.ts`, which documents it) and returns the same
/// pattern in Rust `regex` syntax, with `.` spelled out and `\/` unescaped. Shared fixtures in
/// `companion-parameter-patterns.json` keep both sides identical.
pub(super) fn supported_pattern(pattern: &str) -> Result<String, &'static str> {
    if pattern.len() > PATTERN_CHARACTERS
        || !pattern.bytes().all(|byte| (0x20..=0x7e).contains(&byte))
    {
        return Err(UNSUPPORTED_PATTERN);
    }
    let mut parser = PatternParser {
        bytes: pattern.as_bytes(),
        at: 0,
        out: String::with_capacity(pattern.len()),
        assertions: 0,
        issue: None,
    };
    let size = parser.alternation();
    if let Some(issue) = parser.issue {
        return Err(issue);
    }
    (parser.at == parser.bytes.len() && size.is_some_and(|size| size <= PATTERN_SIZE))
        .then_some(parser.out)
        .ok_or(UNSUPPORTED_PATTERN)
}

struct PatternParser<'a> {
    bytes: &'a [u8],
    at: usize,
    out: String,
    assertions: usize,
    issue: Option<&'static str>,
}

impl PatternParser<'_> {
    fn peek(&self) -> Option<u8> {
        self.bytes.get(self.at).copied()
    }

    fn next(&mut self) -> Option<u8> {
        let byte = self.peek()?;
        self.at += 1;
        Some(byte)
    }

    /// Writes an escaped character in Rust syntax; Rust needs no escape for `/`.
    fn escaped(&mut self, byte: u8) {
        if byte == b'/' {
            self.out.push('/');
        } else {
            self.out.push('\\');
            self.out.push(byte as char);
        }
    }

    fn class_atom(&mut self) -> Option<u8> {
        match self.next()? {
            b'\\' => {
                let escaped = self.next()?;
                (SYNTAX_ESCAPES.contains(&escaped) || escaped == b'-').then(|| {
                    self.escaped(escaped);
                    escaped
                })
            }
            byte if !CLASS_REFUSED.contains(&byte) => {
                self.out.push(byte as char);
                Some(byte)
            }
            _ => None,
        }
    }

    /// Returns the class's size in the shared cost bound (see `companionPattern.ts`): 1, or for a
    /// negated class 2 plus 1 for every 8 items, since each gap between items adds states.
    fn class(&mut self) -> Option<usize> {
        self.out.push('[');
        let negated = self.peek() == Some(b'^');
        if negated {
            self.at += 1;
            self.out.push('^');
        }
        let mut items = 0;
        loop {
            match self.peek()? {
                b']' => {
                    self.at += 1;
                    self.out.push(']');
                    return (items > 0).then_some(if negated { 2 + items / 8 } else { 1 });
                }
                b'-' => {
                    if items > 0 && self.bytes.get(self.at + 1) != Some(&b']') {
                        return None;
                    }
                    self.at += 1;
                    self.out.push_str(r"\-");
                    items += 1;
                }
                _ => {
                    let start = self.class_atom()?;
                    items += 1;
                    if self.peek() == Some(b'-') && self.bytes.get(self.at + 1) != Some(&b']') {
                        self.at += 1;
                        self.out.push('-');
                        if self.class_atom()? < start {
                            return None;
                        }
                    }
                }
            }
        }
    }

    /// `None` for an invalid quantifier, `Some(None)` without one, else the size factor.
    fn quantifier(&mut self) -> Option<Option<usize>> {
        let factor = match self.peek() {
            Some(b'*' | b'?') => 1,
            Some(b'+') => 2,
            Some(b'{') => {
                let digits = |parser: &mut Self| {
                    let start = parser.at;
                    while parser.peek().is_some_and(|byte| byte.is_ascii_digit()) {
                        parser.at += 1;
                    }
                    let text = std::str::from_utf8(&parser.bytes[start..parser.at]).ok()?;
                    (1..=4)
                        .contains(&text.len())
                        .then(|| text.parse::<usize>().ok())
                        .flatten()
                };
                let start = self.at;
                self.at += 1;
                let min = digits(self)?;
                let max = if self.peek() == Some(b',') {
                    self.at += 1;
                    if self.peek() == Some(b'}') {
                        None
                    } else {
                        Some(digits(self)?)
                    }
                } else {
                    Some(min)
                };
                if self.next()? != b'}'
                    || min > PATTERN_COUNT
                    || max.is_some_and(|max| max > PATTERN_COUNT || max < min)
                {
                    return None;
                }
                self.out
                    .push_str(std::str::from_utf8(&self.bytes[start..self.at]).ok()?);
                if self.peek() == Some(b'?') {
                    self.at += 1;
                    self.out.push('?');
                }
                return Some(Some(max.unwrap_or(min + 1).max(1)));
            }
            _ => return Some(None),
        };
        let operator = self.next()?;
        self.out.push(operator as char);
        if self.peek() == Some(b'?') {
            self.at += 1;
            self.out.push('?');
        }
        Some(Some(factor))
    }

    fn sequence(&mut self) -> Option<usize> {
        let mut total = 0usize;
        let mut items = 0;
        while let Some(byte) = self.peek().filter(|byte| !matches!(byte, b'|' | b')')) {
            self.at += 1;
            let assertions_before = self.assertions;
            let mut size = 1;
            let mut quantifiable = true;
            match byte {
                b'^' | b'$' => {
                    self.assertions += 1;
                    size = 0;
                    quantifiable = false;
                    self.out.push(byte as char);
                }
                b'.' => {
                    size = 2;
                    self.out.push_str(ANY_CHARACTER);
                }
                b'\\' => {
                    let escaped = self.next()?;
                    if matches!(escaped, b'b' | b'B' | b'A' | b'z') {
                        // Defer this refusal until an enclosing group has had its quantifier checked.
                        self.assertions += 1;
                        self.issue = Some(UNSUPPORTED_PATTERN);
                        quantifiable = false;
                    } else if !SYNTAX_ESCAPES.contains(&escaped) {
                        return None;
                    }
                    self.escaped(escaped);
                }
                b'[' => size = self.class()?,
                b'(' => {
                    if self.bytes[self.at..].starts_with(b"?:") {
                        self.at += 2;
                    } else if self.peek() == Some(b'?') {
                        return None;
                    }
                    self.out.push_str("(?:");
                    size = self.alternation()?;
                    if self.next()? != b')' {
                        return None;
                    }
                    self.out.push(')');
                }
                _ if META_CHARACTERS.contains(&byte) => return None,
                _ => self.out.push(byte as char),
            }
            let factor = self.quantifier()?;
            if factor.is_some() && !quantifiable {
                return None;
            }
            if byte == b'(' && factor.is_some() && self.assertions > assertions_before {
                self.issue = Some(QUANTIFIED_ASSERTION);
                return None;
            }
            total = total.saturating_add(size.saturating_mul(factor.unwrap_or(1)));
            items += 1;
        }
        (items > 0).then_some(total)
    }

    fn alternation(&mut self) -> Option<usize> {
        let mut total = 0usize;
        loop {
            total = total.saturating_add(self.sequence()?);
            if self.peek() != Some(b'|') {
                return Some(total);
            }
            self.at += 1;
            self.out.push('|');
        }
    }
}

#[derive(Clone, Copy)]
pub(super) struct Values<'a> {
    pub combination: &'a str,
    pub parameters: Option<&'a Parameters>,
}

#[derive(Debug)]
pub(super) struct RenderedStep {
    pub args: Vec<OsString>,
    pub output: Option<PathBuf>,
    pub reads_previous: bool,
}

enum Arg<'a> {
    Literal(&'a str),
    Placeholder(&'a str, &'a str),
}

fn argument(text: &str) -> Result<Arg<'_>, String> {
    if text.contains('\0') {
        return Err("A companion argument contains NUL.".into());
    }
    let Some((prefix, rest)) = text.split_once('{') else {
        return if text.contains('}') {
            Err("Invalid companion placeholder.".into())
        } else {
            Ok(Arg::Literal(text))
        };
    };
    let name = rest
        .strip_suffix('}')
        .ok_or("A companion placeholder must end its argument.")?;
    if name.is_empty()
        || name.contains(['{', '}'])
        || (!prefix.is_empty()
            && !prefix.strip_suffix('=').is_some_and(|key| {
                !key.is_empty()
                    && key
                        .bytes()
                        .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'_' | b'-' | b'.'))
            }))
    {
        return Err(
            "A companion placeholder needs a whole argument or a fixed key= prefix.".into(),
        );
    }
    Ok(Arg::Placeholder(prefix, name))
}

fn parameter(name: &str) -> bool {
    name.starts_with(|ch: char| ch.is_ascii_alphabetic() || ch == '_')
        && name != "__proto__"
        && name
            .bytes()
            .all(|ch| ch.is_ascii_alphanumeric() || matches!(ch, b'_' | b'-'))
}

impl Step {
    pub(super) fn uses_workspace(&self) -> bool {
        self.args
            .iter()
            .any(|arg| matches!(argument(arg), Ok(Arg::Placeholder(_, "workspaceDir"))))
    }
}

impl Pipeline {
    pub(super) fn uses_workspace(&self) -> bool {
        self.steps.iter().any(Step::uses_workspace)
    }

    pub(super) fn tool_path(&self, platform: Platform) -> Result<PathBuf, String> {
        let (path, separators) = match platform {
            Platform::Mac => (&self.tool.macos, &['/'][..]),
            Platform::Windows => (&self.tool.windows, &['/', '\\'][..]),
        };
        let mut result = PathBuf::new();
        for part in path.split(separators) {
            if part.is_empty()
                || matches!(part, "." | "..")
                || part.chars().any(temp_files::unsafe_name_char)
                || (platform == Platform::Windows
                    && (part.ends_with(['.', ' ']) || temp_files::reserved_name(part)))
            {
                return Err(
                    "A companion tool must use a safe relative path inside the app.".into(),
                );
            }
            result.push(part);
        }
        if platform == Platform::Windows
            && !result
                .extension()
                .and_then(|s| s.to_str())
                .is_some_and(|s| s.eq_ignore_ascii_case("exe"))
        {
            return Err("A Windows companion tool must be a native .exe.".into());
        }
        Ok(result)
    }

    pub(super) fn input_extension(&self) -> Option<Extension> {
        self.steps
            .iter()
            .find_map(|step| step.input.as_ref().map(|input| input.extension))
    }

    pub(super) fn validate(&self) -> Result<(), String> {
        self.tool_path(Platform::Mac)?;
        self.tool_path(Platform::Windows)?;
        if !id(&self.id)
            || self.tested_versions.is_empty()
            || self.tested_versions.iter().any(|version| {
                version.is_empty()
                    || version.len() > 80
                    || !version.bytes().all(|c| {
                        c.is_ascii_alphanumeric() || matches!(c, b'.' | b'-' | b'+' | b'_')
                    })
            })
        {
            return Err("A companion pipeline needs an ID and explicit tested versions.".into());
        }
        if self.steps.first().is_none_or(|step| {
            step.id != "preflight"
                || step.args != ["capabilities", "--json"]
                || step.input.is_some()
                || step.inputs.is_some()
        }) {
            return Err(
                "A companion pipeline must begin with preflight capabilities --json.".into(),
            );
        }
        if self.steps.iter().any(|step| {
            step.input
                .as_ref()
                .is_some_and(|input| input.extension != Extension::Xyz)
        }) {
            return Err("Companion confirmation supports only XYZ input.".into());
        }
        if self
            .steps
            .iter()
            .filter(|step| step.input.is_some() || step.inputs.is_some())
            .count()
            > 1
            || self
                .steps
                .iter()
                .any(|step| step.input.is_some() && step.inputs.is_some())
        {
            return Err("Declare single or named inputs on only one companion step.".into());
        }
        if let Some(inputs) = self.named_inputs() {
            let mut names = BTreeSet::new();
            if !(1..=MAX_NAMED_INPUTS).contains(&inputs.len())
                || inputs.iter().any(|input| {
                    !input_name(&input.name) || !names.insert(input.name.to_ascii_lowercase())
                })
            {
                return Err("Declare up to 32 safe, unique companion input names.".into());
            }
        }
        if self.parameters.len() > MAX_PARAMETERS
            || (self.parameters.is_empty() && self.combinations.is_empty())
        {
            return Err("A companion pipeline requires combinations, parameters, or both.".into());
        }
        let mut names = BTreeSet::new();
        let mut placeholders = Parameters::new();
        for parameter in &self.parameters {
            parameter.compile()?;
            if !names.insert(&parameter.name) {
                return Err("Duplicate companion parameter name.".into());
            }
            // Manifest validation checks the argument structure without inventing a matching value.
            placeholders.insert(parameter.name.clone(), String::new());
        }
        let mut ids = BTreeSet::new();
        let mut time = 0;
        for step in &self.steps {
            if !id(&step.id) || !ids.insert(&step.id) || !(1..=300).contains(&step.timeout_seconds)
            {
                return Err(
                    "A companion step needs a unique ID and a timeout of 1 to 300 seconds.".into(),
                );
            }
            time += step.timeout_seconds;
        }
        if time > 600 {
            return Err("Companion timeouts exceed 600 seconds for the pipeline.".into());
        }
        if let Some(open) = &self.open {
            if open.json_field.len() > 64
                || !parameter(&open.json_field)
                || matches!(open.json_field.as_str(), "constructor" | "prototype")
            {
                return Err("A companion output needs a safe top-level JSON field name.".into());
            }
            let index = self
                .steps
                .iter()
                .position(|step| step.id == open.step && step.id != "preflight")
                .ok_or("A companion output must name a declared step after preflight.")?;
            if !self.steps[..=index].iter().any(Step::uses_workspace) {
                return Err("Use {workspaceDir} at or before the companion output step.".into());
            }
        }
        for (combo, values) in &self.combinations {
            if !id(combo) {
                return Err("Invalid companion combination ID.".into());
            }
            for (name, value) in values {
                if name == "rebuildAs" {
                    if value == combo || !self.combinations.contains_key(value) {
                        return Err("A rebuild must name another declared combination.".into());
                    }
                } else if !parameter(name) || !combination_value(value, 32) {
                    return Err(
                        "A companion parameter must be a safe single value of up to 32 characters."
                            .into(),
                    );
                }
            }
        }
        for combination in self
            .combinations
            .keys()
            .map(String::as_str)
            .chain(self.combinations.is_empty().then_some(""))
        {
            self.validate_render(Values {
                combination,
                parameters: Some(&placeholders),
            })?;
        }
        Ok(())
    }

    fn named_inputs(&self) -> Option<&[NamedInput]> {
        self.steps.iter().find_map(|step| step.inputs.as_deref())
    }

    pub(super) fn validate_candidate(
        &self,
        combination: &str,
        input: &Candidate,
    ) -> Result<(), String> {
        if !self.valid_combination(combination)
            || self.input_extension() != input.input.as_ref().map(|input| input.extension)
        {
            return Err(
                "The companion requires a declared combination and the declared input extension."
                    .into(),
            );
        }
        match (self.named_inputs(), &input.inputs) {
            (Some(declared), Some(provided))
                if declared.len() == provided.len()
                    && declared.iter().all(|input| {
                        provided
                            .get(&input.name)
                            .is_some_and(|value| value.extension == input.extension)
                    }) => {}
            (None, None) => {}
            _ => {
                return Err(
                    "Supply exactly the named inputs declared by the companion pipeline.".into(),
                )
            }
        }

        let values = input.parameters.as_ref();
        if values.map_or(0, Parameters::len) != self.parameters.len() {
            return Err("Supply exactly the parameters declared by the companion pipeline.".into());
        }
        for parameter in &self.parameters {
            let value = values
                .and_then(|values| values.get(&parameter.name))
                .ok_or_else(|| format!("Missing companion parameter \"{}\".", parameter.name))?;
            if !parameter_value(value, parameter.max_length)
                || !parameter.compile()?.is_match(value)
            {
                return Err(format!(
                    "Companion parameter \"{}\" does not match its declaration.",
                    parameter.name
                ));
            }
        }
        self.validate_render(Values {
            combination,
            parameters: values,
        })
    }

    pub(super) fn valid_combination(&self, combination: &str) -> bool {
        if self.combinations.is_empty() {
            combination.is_empty()
        } else {
            self.combinations.contains_key(combination)
        }
    }

    fn validate_render(&self, values: Values<'_>) -> Result<(), String> {
        let mut previous = None;
        let mut previous_id = "";
        for step in &self.steps {
            let rendered = self.render_with(
                step,
                values,
                Path::new("handoff"),
                "cdx_input",
                previous.as_deref(),
                Some(Path::new("workspace")),
            )?;
            if rendered.args.first().is_some_and(|arg| arg == "inspect")
                && (!rendered.reads_previous
                    || previous_id != "build"
                    || step.args.get(1).is_none_or(|arg| arg != "{previousOutput}"))
            {
                return Err(
                    "Inspect requires the declared file from the preceding build step.".into(),
                );
            }
            previous = rendered.output;
            previous_id = &step.id;
        }
        Ok(())
    }

    #[cfg(test)]
    pub(super) fn render(
        &self,
        step: &Step,
        combination: &str,
        directory: &Path,
        stem: &str,
        previous: Option<&Path>,
    ) -> Result<RenderedStep, String> {
        self.render_with(
            step,
            Values {
                combination,
                parameters: None,
            },
            directory,
            stem,
            previous,
            None,
        )
    }

    pub(super) fn render_with(
        &self,
        step: &Step,
        values: Values<'_>,
        directory: &Path,
        stem: &str,
        previous: Option<&Path>,
        workspace: Option<&Path>,
    ) -> Result<RenderedStep, String> {
        if !self.valid_combination(values.combination) {
            return Err("Choose a declared companion combination.".into());
        }
        let combination = self.combinations.get(values.combination);
        let mut rendered = RenderedStep {
            args: Vec::new(),
            output: None,
            reads_previous: false,
        };
        for text in &step.args {
            let (prefix, name) = match argument(text)? {
                Arg::Literal(literal) => {
                    rendered.args.push(literal.into());
                    continue;
                }
                Arg::Placeholder(prefix, name) => (prefix, name),
            };
            // File placeholders ({outputFile:ext}, {previousOutput}) reach the companion as
            // `companion_path_text`; `rendered.output` keeps the path ChemDraft itself checks
            // and reads. Directory placeholders ({inputDir}, {workspaceDir}) keep the path as
            // given, so a verbatim (`\\?\`) folder stays verbatim: the companion builds longer
            // paths beneath it, and MAX_PATH applies to those. A folder short enough for its
            // ordinary form can still hold files past MAX_PATH, which Win32 refuses without
            // long-path support; the verbatim form reaches them.
            let mut arg = OsString::from(prefix);
            match name {
                "inputDir" if self.input_extension().is_some() || self.named_inputs().is_some() => {
                    arg.push(directory)
                }
                "inputStem" if self.input_extension().is_some() => arg.push(stem),
                "workspaceDir" => {
                    arg.push(workspace.ok_or("The companion workspace is unavailable.")?);
                }
                _ if name.strip_prefix("inputStem.").is_some_and(|stem| {
                    self.named_inputs()
                        .is_some_and(|inputs| inputs.iter().any(|input| input.name == stem))
                }) =>
                {
                    arg.push(&name["inputStem.".len()..])
                }
                _ if name.starts_with("param.") => {
                    let value = values
                        .parameters
                        .and_then(|values| values.get(&name["param.".len()..]))
                        .ok_or("The companion placeholder needs a declared parameter value.")?;
                    arg.push(value);
                }
                "previousOutput" => {
                    let previous = previous
                        .ok_or("The preceding companion step did not declare an output file.")?;
                    arg.push(companion_path::companion_path_text(previous));
                    rendered.reads_previous = true;
                }
                _ if name.starts_with("outputFile:") => {
                    let ext: Extension = serde_json::from_value(name["outputFile:".len()..].into())
                        .map_err(|_| "A companion output extension is not allowed.")?;
                    let path = directory.join(format!("output-{}.{}", step.id, ext.as_str()));
                    if rendered.output.as_ref().is_some_and(|old| old != &path) {
                        return Err("A companion step can declare only one output file.".into());
                    }
                    arg.push(companion_path::companion_path_text(&path));
                    rendered.output = Some(path);
                }
                _ if name.starts_with("combination.") => {
                    let key = &name["combination.".len()..];
                    let value = combination
                        .and_then(|row| row.get(key))
                        .filter(|value| {
                            key != "rebuildAs" && parameter(key) && combination_value(value, 32)
                        })
                        .ok_or(
                            "The companion placeholder needs a declared, safe combination value.",
                        )?;
                    arg.push(value);
                }
                _ => {
                    return Err(
                        "An app companion argument contains an undeclared placeholder.".into(),
                    )
                }
            }
            rendered.args.push(arg);
        }
        Ok(rendered)
    }

    pub(super) fn digest(&self) -> String {
        let mut canonical = serde_json::to_value(self).expect("serializable pipeline");
        canonical.sort_all_objects();
        format!("{:x}", Sha256::digest(canonical.to_string().as_bytes()))
    }

    pub(super) fn describe(&self, platform: Platform) -> Result<String, String> {
        let path = self.tool_path(platform)?;
        let tool = path
            .file_name()
            .ok_or("The companion tool is missing.")?
            .to_string_lossy();
        Ok(self
            .steps
            .iter()
            .map(|step| format!("{tool} {}", step.args.join(" ")))
            .collect::<Vec<_>>()
            .join("\n"))
    }
}

#[derive(Clone, Copy)]
pub(super) enum OpenRoute {
    Document,
    StartupArgument,
}

pub(super) fn companion_open_command(
    platform: Platform,
    app: &Path,
    executable: &Path,
    file: &Path,
    workspace_output: bool,
    running: impl FnOnce() -> bool,
) -> (PathBuf, Vec<OsString>) {
    let route = if platform == Platform::Mac && workspace_output && !running() {
        OpenRoute::StartupArgument
    } else {
        OpenRoute::Document
    };
    open_command(platform, app, executable, file, route)
}

pub(super) fn open_command(
    platform: Platform,
    app: &Path,
    executable: &Path,
    file: &Path,
    route: OpenRoute,
) -> (PathBuf, Vec<OsString>) {
    match platform {
        Platform::Mac => (
            PathBuf::from("/usr/bin/open"),
            vec![
                "-a".into(),
                app.into(),
                match route {
                    OpenRoute::Document => "--",
                    OpenRoute::StartupArgument => "--args",
                }
                .into(),
                file.into(),
            ],
        ),
        // The verified executable receives the file in both cases. A running single-instance
        // Windows app uses its own open-document forwarding for the second invocation. The app
        // gets the ordinary form of a verbatim path when it names the same file, so its own file
        // field reads `C:\a\x.cif`; nothing on ChemDraft's side uses this text.
        Platform::Windows => (
            executable.to_owned(),
            vec![companion_path::companion_path_text(file)],
        ),
    }
}

#[cfg(test)]
mod pattern_tests {
    use super::{supported_pattern, Parameter, PATTERN_SIZE};
    use serde_json::Value;

    fn parameter(pattern: &str) -> Parameter {
        Parameter {
            name: "value".into(),
            label: "Value".into(),
            pattern: pattern.into(),
            max_length: 64,
        }
    }

    /// A negated class of `items` single, non-adjacent printable characters: the most gaps, so
    /// the largest automaton, for its item count.
    fn fragmented_negated_class(items: usize) -> String {
        let characters: String = (0x20u8..=0x7e)
            .step_by(2)
            .map(char::from)
            .filter(|character| !r"\[]-^&~".contains(*character))
            .take(items)
            .collect();
        assert_eq!(characters.len(), items);
        format!("[^{characters}]")
    }

    // The size bound, not the compile limit, decides: every fixture the SDK refuses is refused
    // before compiling, by the same grammar and the same cost (plugin-api companionPattern.ts).
    #[test]
    fn shared_fixture_patterns_are_decided_by_the_size_bound_before_compiling() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../../packages/plugin-api/src/__fixtures__/companion-parameter-patterns.json"
        ))
        .unwrap();
        for case in fixture["cases"].as_array().unwrap() {
            let pattern = case["pattern"].as_str().unwrap();
            // Parameter::compile also requires whole-value anchors.
            let anchored = pattern.starts_with('^')
                && pattern.strip_suffix('$').is_some_and(|head| {
                    head.bytes().rev().take_while(|byte| *byte == b'\\').count() % 2 == 0
                });
            assert_eq!(
                anchored && supported_pattern(pattern).is_ok(),
                case["valid"].as_bool().unwrap(),
                "{pattern}"
            );
        }
    }

    // Any pattern inside the bound compiles under the 1 MiB backstop, including the worst case:
    // a fragmented negated class repeated as often as its cost allows, beside an alternative.
    #[test]
    fn worst_case_patterns_inside_the_size_bound_compile() {
        for items in [1, 7, 8, 15, 16, 31, 44] {
            let class = fragmented_negated_class(items);
            let cost = 2 + items / 8;
            let repeat = (PATTERN_SIZE - 2) / cost;
            for pattern in [
                format!("^ok$|^{class}{{{repeat}}}$"),
                format!("^(?:ok|(?:{class}){{{repeat}}})$"),
            ] {
                assert!(supported_pattern(&pattern).is_ok(), "{pattern}");
                assert!(parameter(&pattern).compile().is_ok(), "{pattern}");
                // One more repetition is over the bound, and refused before compiling.
                let over =
                    pattern.replace(&format!("{{{repeat}}}"), &format!("{{{}}}", repeat + 1));
                assert!(supported_pattern(&over).is_err(), "{over}");
            }
        }
    }

    // The SDK runs the same fixture (plugin-api companionPattern.test.ts).
    #[test]
    fn shared_parameter_pattern_fixtures_match_sdk_validation() {
        let fixture: Value = serde_json::from_str(include_str!(
            "../../../../../packages/plugin-api/src/__fixtures__/companion-parameter-patterns.json"
        ))
        .unwrap();
        for case in fixture["cases"].as_array().unwrap() {
            let pattern = case["pattern"].as_str().unwrap();
            let compiled = parameter(pattern).compile();
            if let Some(reason) = case["reason"].as_str() {
                assert_eq!(
                    compiled.as_ref().err().map(String::as_str),
                    Some(reason),
                    "{pattern}"
                );
            }
            assert_eq!(
                compiled.is_ok(),
                case["valid"].as_bool().unwrap(),
                "{pattern}: {:?}",
                compiled.as_ref().err()
            );
            let Ok(regex) = compiled else { continue };
            for (key, expected) in [("matches", true), ("rejects", false)] {
                for value in case[key].as_array().unwrap() {
                    let value = value.as_str().unwrap();
                    assert_eq!(regex.is_match(value), expected, "{pattern} on {value:?}");
                }
            }
        }
    }
}
