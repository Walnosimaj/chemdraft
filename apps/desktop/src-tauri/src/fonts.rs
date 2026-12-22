use std::{
    collections::{BTreeMap, BTreeSet},
    sync::{Arc, OnceLock},
};

use resvg::usvg;

#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd, serde::Serialize)]
#[serde(rename_all = "lowercase")]
pub(crate) enum SystemFontStyle {
    Normal,
    Italic,
}

#[derive(Clone, Debug, Eq, PartialEq, Ord, PartialOrd, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SystemFontFace {
    weight: u16,
    style: SystemFontStyle,
}

#[derive(Clone, Debug, Eq, PartialEq, serde::Serialize)]
#[serde(rename_all = "camelCase")]
pub(crate) struct SystemFontFamily {
    family: String,
    faces: Vec<SystemFontFace>,
}

/// System fonts are scanned from disk once and shared by raster export and UI font discovery.
/// `load_system_fonts` walks every OS font directory (hundreds of ms, and over a
/// second on Windows installs with many fonts), so ownership lives here instead of in
/// any one feature surface.
pub(crate) fn shared_fontdb() -> Arc<usvg::fontdb::Database> {
    shared_fonts().0.clone()
}

/// Whether the shared database has a font that can draw text (see [`GenericFamilyRepair`]).
pub(crate) fn shared_fontdb_has_text_font() -> bool {
    shared_fonts().1.text_font_installed
}

fn shared_fonts() -> &'static (Arc<usvg::fontdb::Database>, GenericFamilyRepair) {
    static FONTDB: OnceLock<(Arc<usvg::fontdb::Database>, GenericFamilyRepair)> = OnceLock::new();
    FONTDB.get_or_init(|| {
        let mut db = usvg::fontdb::Database::new();
        db.load_system_fonts();
        let repair = repair_generic_families(&mut db);
        if !repair.text_font_installed {
            log::warn!("No usable font for text is installed; image exports with text will fail.");
        }
        (Arc::new(db), repair)
    })
}

/// Installed stand-ins for Arial, tried in order when Arial is not installed.
const SANS_SERIF_STAND_INS: [&str; 8] = [
    "Liberation Sans",
    "Arimo",
    "Nimbus Sans",
    "DejaVu Sans",
    "Noto Sans",
    "Adwaita Sans",
    "Cantarell",
    "Open Sans",
];
const SERIF_STAND_INS: [&str; 5] = [
    "Liberation Serif",
    "Tinos",
    "Nimbus Roman",
    "DejaVu Serif",
    "Noto Serif",
];
const MONOSPACE_STAND_INS: [&str; 5] = [
    "Liberation Mono",
    "Cousine",
    "Nimbus Mono PS",
    "DejaVu Sans Mono",
    "Noto Sans Mono",
];

/// What [`repair_generic_families`] found.
#[derive(Clone, Debug, Eq, PartialEq)]
pub(crate) struct GenericFamilyRepair {
    /// True when a family the label request `Arial, Helvetica, sans-serif` (then `serif`) can end
    /// in is installed: Arial, Helvetica, or the sans-serif or serif family after the repair.
    pub(crate) text_font_installed: bool,
}

/// Point the generic families of `db` at installed fonts.
///
/// The app writes `Arial, Helvetica, sans-serif`, and usvg appends `serif` as the last resort for
/// every request. fontdb matches names exactly and takes its generic families from the last
/// fontconfig alias it reads, which can name a font that is not installed (FreeSans on Fedora), so
/// on a system without Arial every label would be dropped. A generic family is set only when the
/// family it names is not installed, or when Arial is not installed; it then points at its usual
/// font (Arial, Times New Roman, Courier New) if installed, else at the first installed stand-in.
/// Where every configured family is installed and so is Arial (macOS, Windows), nothing changes.
pub(crate) fn repair_generic_families(db: &mut usvg::fontdb::Database) -> GenericFamilyRepair {
    use usvg::fontdb::Family;

    let arial_installed = installed_family(db, "Arial").is_some();
    let sans_serif = repair_generic(
        db,
        arial_installed,
        Family::SansSerif,
        "Arial",
        &SANS_SERIF_STAND_INS,
        None,
    );
    let serif = repair_generic(
        db,
        arial_installed,
        Family::Serif,
        "Times New Roman",
        &SERIF_STAND_INS,
        sans_serif.clone(),
    );
    repair_generic(
        db,
        arial_installed,
        Family::Monospace,
        "Courier New",
        &MONOSPACE_STAND_INS,
        sans_serif.clone().or_else(|| serif.clone()),
    );

    GenericFamilyRepair {
        text_font_installed: arial_installed
            || installed_family(db, "Helvetica").is_some()
            || sans_serif.is_some()
            || serif.is_some(),
    }
}

/// Repair one generic family (see [`repair_generic_families`]) and return the family it names
/// afterwards, if that is installed.
fn repair_generic(
    db: &mut usvg::fontdb::Database,
    arial_installed: bool,
    generic: usvg::fontdb::Family<'_>,
    usual: &str,
    stand_ins: &[&str],
    last_resort: Option<String>,
) -> Option<String> {
    use usvg::fontdb::Family;

    let configured = installed_family(db, db.family_name(&generic));
    if arial_installed && configured.is_some() {
        return configured;
    }
    let family = installed_family(db, usual)
        .or_else(|| first_installed(db, stand_ins))
        .or(configured)
        .or(last_resort)?;
    match generic {
        Family::Serif => db.set_serif_family(family.clone()),
        Family::Monospace => db.set_monospace_family(family.clone()),
        _ => db.set_sans_serif_family(family.clone()),
    }
    Some(family)
}

fn first_installed(db: &usvg::fontdb::Database, families: &[&str]) -> Option<String> {
    families
        .iter()
        .find_map(|family| installed_family(db, family))
}

/// The installed spelling of `family`, compared without regard to case; fontdb matches exactly.
fn installed_family(db: &usvg::fontdb::Database, family: &str) -> Option<String> {
    db.faces().find_map(|face| {
        face.families
            .iter()
            .find(|(name, _)| name.eq_ignore_ascii_case(family))
            .map(|(name, _)| name.clone())
    })
}

#[tauri::command]
pub(crate) async fn list_system_fonts() -> Result<Vec<SystemFontFamily>, String> {
    tauri::async_runtime::spawn_blocking(system_font_catalog)
        .await
        .map_err(|error| format!("Could not list system fonts: {error}"))
}

pub(crate) fn system_font_catalog() -> Vec<SystemFontFamily> {
    static CATALOG: OnceLock<Vec<SystemFontFamily>> = OnceLock::new();
    CATALOG.get_or_init(collect_system_font_catalog).clone()
}

fn collect_system_font_catalog() -> Vec<SystemFontFamily> {
    let db = shared_fontdb();
    let mut families = BTreeMap::<String, BTreeSet<SystemFontFace>>::new();
    for face in db.faces() {
        let style = match face.style {
            usvg::fontdb::Style::Normal => SystemFontStyle::Normal,
            usvg::fontdb::Style::Italic | usvg::fontdb::Style::Oblique => SystemFontStyle::Italic,
        };
        let font_face = SystemFontFace {
            weight: face.weight.0.clamp(1, 1000),
            style,
        };
        for (family, _) in &face.families {
            let family = family.trim();
            if family.is_empty() || family.chars().any(|character| character.is_control()) {
                continue;
            }
            families
                .entry(family.to_string())
                .or_default()
                .insert(font_face.clone());
        }
    }

    for family in [
        "Arial",
        "Helvetica",
        "Times New Roman",
        "Courier New",
        "sans-serif",
        "serif",
        "monospace",
    ] {
        families
            .entry(family.to_string())
            .or_default()
            .insert(SystemFontFace {
                weight: 400,
                style: SystemFontStyle::Normal,
            });
    }

    families
        .into_iter()
        .map(|(family, faces)| SystemFontFamily {
            family,
            faces: faces.into_iter().collect(),
        })
        .collect()
}

/// A font database holding faces with no font data, for tests that only query names and weights.
#[cfg(test)]
pub(crate) fn test_fontdb(faces: &[(&str, u16)]) -> usvg::fontdb::Database {
    use usvg::fontdb;
    let mut db = fontdb::Database::new();
    // Generic families as fontconfig on Fedora leaves them: named after fonts that are not installed.
    db.set_sans_serif_family("FreeSans");
    db.set_serif_family("FreeSerif");
    db.set_monospace_family("FreeMono");
    for (family, weight) in faces {
        db.push_face_info(fontdb::FaceInfo {
            id: fontdb::ID::dummy(),
            source: fontdb::Source::Binary(Arc::new(Vec::<u8>::new())),
            index: 0,
            families: vec![(family.to_string(), fontdb::Language::English_UnitedStates)],
            post_script_name: format!("{}-{weight}", family.replace(' ', "")),
            style: fontdb::Style::Normal,
            weight: fontdb::Weight(*weight),
            stretch: fontdb::Stretch::Normal,
            monospaced: false,
        });
    }
    db
}

#[cfg(test)]
mod tests {
    use super::*;
    use usvg::fontdb::{Family, Query, Weight};

    /// The query usvg's default font selector makes for the app's labels: the listed families,
    /// then `serif` as the last resort.
    fn label_face(db: &usvg::fontdb::Database, weight: u16) -> Option<String> {
        let families = [
            Family::Name("Arial"),
            Family::Name("Helvetica"),
            Family::SansSerif,
            Family::Serif,
        ];
        let id = db.query(&Query {
            families: &families,
            weight: Weight(weight),
            ..Query::default()
        })?;
        db.face(id).map(|face| face.post_script_name.clone())
    }

    fn generic_families(db: &usvg::fontdb::Database) -> [String; 3] {
        [Family::SansSerif, Family::Serif, Family::Monospace]
            .map(|family| db.family_name(&family).to_string())
    }

    #[test]
    fn liberation_sans_stands_in_for_a_missing_arial_ahead_of_a_decoy_listed_first() {
        let mut db = test_fontdb(&[
            ("Wingdings", 400),
            ("Liberation Sans", 400),
            ("Liberation Sans", 700),
        ]);
        assert_eq!(
            label_face(&db, 400),
            None,
            "labels are dropped without the repair"
        );

        let repair = repair_generic_families(&mut db);

        assert!(repair.text_font_installed);
        assert_eq!(label_face(&db, 400).as_deref(), Some("LiberationSans-400"));
        assert_eq!(
            generic_families(&db),
            ["Liberation Sans", "Liberation Sans", "Liberation Sans"]
        );
    }

    #[test]
    fn bold_labels_pick_the_bold_face_of_the_stand_in() {
        let mut db = test_fontdb(&[
            ("Wingdings", 400),
            ("Liberation Sans", 400),
            ("Liberation Sans", 700),
        ]);
        repair_generic_families(&mut db);
        assert_eq!(label_face(&db, 700).as_deref(), Some("LiberationSans-700"));
    }

    #[test]
    fn a_missing_text_box_font_falls_back_to_the_serif_stand_in() {
        let mut db = test_fontdb(&[
            ("Wingdings", 400),
            ("Liberation Sans", 400),
            ("Liberation Serif", 400),
            ("Liberation Mono", 400),
        ]);
        repair_generic_families(&mut db);
        assert_eq!(
            generic_families(&db),
            ["Liberation Sans", "Liberation Serif", "Liberation Mono"]
        );
        let id = db
            .query(&Query {
                families: &[Family::Name("Comic Sans MS"), Family::Serif],
                ..Query::default()
            })
            .unwrap();
        assert_eq!(db.face(id).unwrap().post_script_name, "LiberationSerif-400");
    }

    #[test]
    fn with_arial_installed_aliases_to_absent_fonts_point_at_the_usual_fonts() {
        // Fedora: Arial installed, generic families aliased to FreeSans, FreeSerif and FreeMono.
        let mut db = test_fontdb(&[
            ("Liberation Sans", 400),
            ("Arial", 400),
            ("Times New Roman", 400),
            ("Courier New", 400),
        ]);
        let repair = repair_generic_families(&mut db);
        assert!(repair.text_font_installed);
        assert_eq!(
            generic_families(&db),
            ["Arial", "Times New Roman", "Courier New"]
        );
        assert_eq!(label_face(&db, 400).as_deref(), Some("Arial-400"));

        // Without Times New Roman and Courier New, serif and monospace take their stand-ins.
        let mut db = test_fontdb(&[
            ("Arial", 400),
            ("Liberation Serif", 400),
            ("DejaVu Sans Mono", 400),
        ]);
        repair_generic_families(&mut db);
        assert_eq!(
            generic_families(&db),
            ["Arial", "Liberation Serif", "DejaVu Sans Mono"]
        );
    }

    #[test]
    fn nothing_changes_when_arial_and_every_configured_family_are_installed() {
        let mut db = test_fontdb(&[
            ("Arial", 400),
            ("Liberation Sans", 400),
            ("Liberation Serif", 400),
            ("FreeSans", 400),
            ("FreeSerif", 400),
            ("FreeMono", 400),
        ]);
        assert!(repair_generic_families(&mut db).text_font_installed);
        assert_eq!(generic_families(&db), ["FreeSans", "FreeSerif", "FreeMono"]);

        // fontdb's own defaults, as on macOS and Windows.
        let mut db = usvg::fontdb::Database::new();
        for face in test_fontdb(&[
            ("Arial", 400),
            ("Times New Roman", 400),
            ("Courier New", 400),
        ])
        .faces()
        {
            db.push_face_info(face.clone());
        }
        let before = generic_families(&db);
        repair_generic_families(&mut db);
        assert_eq!(generic_families(&db), before);
    }

    #[test]
    fn helvetica_alone_or_a_serif_alone_still_draws_labels() {
        let mut db = test_fontdb(&[("Wingdings", 400), ("Helvetica", 400)]);
        assert!(repair_generic_families(&mut db).text_font_installed);
        assert_eq!(label_face(&db, 400).as_deref(), Some("Helvetica-400"));

        let mut db = test_fontdb(&[("Wingdings", 400), ("Liberation Serif", 400)]);
        assert!(repair_generic_families(&mut db).text_font_installed);
        assert_eq!(
            generic_families(&db),
            ["FreeSans", "Liberation Serif", "Liberation Serif"]
        );
        assert_eq!(label_face(&db, 400).as_deref(), Some("LiberationSerif-400"));
    }

    #[test]
    fn the_shared_database_has_been_repaired() {
        // The database every raster export uses (`export::export_svg_options`).
        let db = shared_fontdb();
        // Serif and monospace fall back to sans-serif, so all three are installed with any of these.
        if std::iter::once("Arial")
            .chain(SANS_SERIF_STAND_INS)
            .any(|family| installed_family(&db, family).is_some())
        {
            for generic in [Family::SansSerif, Family::Serif, Family::Monospace] {
                let name = db.family_name(&generic);
                assert!(
                    installed_family(&db, name).is_some(),
                    "{name} is not installed"
                );
            }
        }
        let mut fresh = (*db).clone();
        assert_eq!(
            shared_fontdb_has_text_font(),
            repair_generic_families(&mut fresh).text_font_installed
        );
        // The repair is settled: running it again changes nothing.
        assert_eq!(generic_families(&fresh), generic_families(&db));
    }

    #[test]
    fn dejavu_stands_in_when_it_is_the_only_family_installed() {
        let mut db = test_fontdb(&[
            ("DejaVu Sans Mono", 400),
            ("DejaVu Serif", 400),
            ("DejaVu Sans", 400),
            ("DejaVu Sans", 700),
        ]);
        assert!(repair_generic_families(&mut db).text_font_installed);
        assert_eq!(
            generic_families(&db),
            ["DejaVu Sans", "DejaVu Serif", "DejaVu Sans Mono"]
        );
        assert_eq!(label_face(&db, 400).as_deref(), Some("DejaVuSans-400"));

        // Serif and monospace fall back to the repaired sans-serif family.
        let mut db = test_fontdb(&[("DejaVu Sans", 400)]);
        repair_generic_families(&mut db);
        assert_eq!(
            generic_families(&db),
            ["DejaVu Sans", "DejaVu Sans", "DejaVu Sans"]
        );
    }

    #[test]
    fn stand_ins_match_without_regard_to_case_and_use_the_installed_spelling() {
        let mut db = test_fontdb(&[("LIBERATION sans", 400)]);
        repair_generic_families(&mut db);
        assert_eq!(db.family_name(&Family::SansSerif), "LIBERATION sans");
        assert_eq!(label_face(&db, 400).as_deref(), Some("LIBERATIONsans-400"));
    }

    #[test]
    fn an_installed_configured_family_is_kept_when_no_stand_in_is_installed() {
        let mut db = test_fontdb(&[("Wingdings", 400), ("FreeSans", 400)]);
        assert!(repair_generic_families(&mut db).text_font_installed);
        assert_eq!(generic_families(&db), ["FreeSans", "FreeSans", "FreeSans"]);
    }

    #[test]
    fn reports_no_text_font_when_nothing_usable_is_installed() {
        let mut db = test_fontdb(&[("Wingdings", 400)]);
        let repair = repair_generic_families(&mut db);
        assert!(!repair.text_font_installed);
        assert_eq!(generic_families(&db), ["FreeSans", "FreeSerif", "FreeMono"]);

        let mut db = test_fontdb(&[]);
        assert!(!repair_generic_families(&mut db).text_font_installed);
    }

    #[test]
    fn catalog_contains_sorted_deduplicated_public_font_metadata() {
        let catalog = system_font_catalog();
        assert!(!catalog.is_empty());
        assert!(catalog
            .windows(2)
            .all(|pair| pair[0].family <= pair[1].family));
        assert!(catalog.iter().any(|family| family.family == "Arial"));
        for family in catalog {
            assert!(!family.family.is_empty());
            assert!(!family.family.contains('/'));
            assert!(family.faces.windows(2).all(|pair| pair[0] <= pair[1]));
            assert!(family
                .faces
                .iter()
                .all(|face| (1..=1000).contains(&face.weight)));
        }
    }
}
