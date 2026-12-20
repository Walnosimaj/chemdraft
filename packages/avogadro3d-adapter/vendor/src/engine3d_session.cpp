// The Interactive 3D session: one Engine3dSession per 3D workspace, fed one protocol request line
// at a time. vendor/cmake compiles it with Emscripten into the WebAssembly module
// (avogadro3d.wasm) that each Interactive 3D worker runs; vendor/BUILD.md gives the recipe.
#include <algorithm>
#include <chrono>
#include <cmath>
#include <cstdlib>
#include <iomanip>
#include <limits>
#include <memory>
#include <sstream>
#include <string>
#include <vector>

#include <emscripten/bind.h>

#include <Eigen/Core>
#include <Eigen/Dense>
#include <avogadro/calc/energyoptimizer.h>
#include <avogadro/calc/uff.h>
#include <avogadro/core/elements.h>
#include <avogadro/core/molecule.h>
#include <avogadro/core/vector.h>

namespace {

constexpr int kProtocolVersion = 2;

// The engine identity emitCommit and buildInfo report.
constexpr const char kEngineName[] = "avogadro3d-wasm";
constexpr const char kEngineVersion[] = "engine3d-module-1";

struct Coordinate {
  double x;
  double y;
  double z;
};

struct Bond {
  int from;
  int to;
  int order;
};

struct MolfileGeometry {
  std::vector<std::string> elements;
  std::vector<Coordinate> coordinates;
  std::vector<Bond> bonds;
  std::vector<int> formalCharges;
};

struct ForceFieldReport {
  bool avogadroBacked;
  bool ok;
  std::string name;
  std::string status;
  double energy;
  std::string warning;
};

ForceFieldReport notRunForceFieldReport() {
  return {
      false,
      false,
      "avogadro-placeholder",
      "not-run",
      std::numeric_limits<double>::quiet_NaN(),
      "Avogadro Core/Calc was not linked in this build."};
}

std::string jsonNumber(double value) {
  if (!std::isfinite(value)) {
    return "null";
  }
  std::ostringstream out;
  out << std::setprecision(10) << value;
  return out.str();
}

std::string jsonEscape(const std::string& value) {
  std::string escaped;
  escaped.reserve(value.size());
  for (const char ch : value) {
    if (ch == '"' || ch == '\\') {
      escaped.push_back('\\');
    }
    escaped.push_back(ch);
  }
  return escaped;
}

std::string forceFieldJson(const ForceFieldReport& report) {
  std::ostringstream out;
  out << "{\"name\":\"" << jsonEscape(report.name)
      << "\",\"status\":\"" << jsonEscape(report.status) << "\"";
  if (std::isfinite(report.energy)) {
    out << ",\"energy\":" << jsonNumber(report.energy)
        << ",\"energyUnits\":\"kJ/mol\"";
  }
  out << ",\"avogadroBacked\":" << (report.avogadroBacked ? "true" : "false");
  if (!report.warning.empty()) {
    out << ",\"warning\":\"" << jsonEscape(report.warning) << "\"";
  }
  out << "}";
  return out.str();
}

std::string warningsJson(const ForceFieldReport& report) {
  if (report.warning.empty()) {
    return "[]";
  }
  return "[\"" + jsonEscape(report.warning) + "\"]";
}

std::string jsonUnescape(const std::string& value) {
  std::string unescaped;
  unescaped.reserve(value.size());
  bool escaped = false;
  for (const char ch : value) {
    if (escaped) {
      switch (ch) {
        case 'n':
          unescaped.push_back('\n');
          break;
        case 'r':
          unescaped.push_back('\r');
          break;
        case 't':
          unescaped.push_back('\t');
          break;
        case '"':
        case '\\':
        case '/':
          unescaped.push_back(ch);
          break;
        default:
          unescaped.push_back(ch);
          break;
      }
      escaped = false;
      continue;
    }
    if (ch == '\\') {
      escaped = true;
      continue;
    }
    unescaped.push_back(ch);
  }
  return unescaped;
}

std::string jsonStringValue(const std::string& json, const std::string& key) {
  const std::string needle = "\"" + key + "\"";
  const std::size_t keyPos = json.find(needle);
  if (keyPos == std::string::npos) {
    return "";
  }
  const std::size_t colon = json.find(':', keyPos + needle.size());
  if (colon == std::string::npos) {
    return "";
  }
  const std::size_t startQuote = json.find('"', colon + 1);
  if (startQuote == std::string::npos) {
    return "";
  }
  std::string raw;
  bool escaped = false;
  for (std::size_t index = startQuote + 1; index < json.size(); ++index) {
    const char ch = json[index];
    if (escaped) {
      raw.push_back('\\');
      raw.push_back(ch);
      escaped = false;
      continue;
    }
    if (ch == '\\') {
      escaped = true;
      continue;
    }
    if (ch == '"') {
      return jsonUnescape(raw);
    }
    raw.push_back(ch);
  }
  return "";
}

std::vector<std::string> jsonStringArrayValue(const std::string& json, const std::string& key) {
  std::vector<std::string> values;
  const std::string needle = "\"" + key + "\"";
  const std::size_t keyPos = json.find(needle);
  if (keyPos == std::string::npos) {
    return values;
  }
  const std::size_t colon = json.find(':', keyPos + needle.size());
  const std::size_t open = colon == std::string::npos ? std::string::npos : json.find('[', colon + 1);
  const std::size_t close = open == std::string::npos ? std::string::npos : json.find(']', open + 1);
  if (open == std::string::npos || close == std::string::npos) {
    return values;
  }

  std::size_t cursor = open + 1;
  while (cursor < close) {
    const std::size_t startQuote = json.find('"', cursor);
    if (startQuote == std::string::npos || startQuote >= close) {
      break;
    }
    std::string value;
    bool escaped = false;
    for (std::size_t index = startQuote + 1; index < close; ++index) {
      const char ch = json[index];
      if (escaped) {
        value.push_back(ch);
        escaped = false;
        continue;
      }
      if (ch == '\\') {
        escaped = true;
        continue;
      }
      if (ch == '"') {
        values.push_back(value);
        cursor = index + 1;
        break;
      }
      value.push_back(ch);
    }
    if (cursor <= startQuote) {
      break;
    }
  }
  return values;
}

double jsonDoubleValue(const std::string& json, const std::string& key, double fallback) {
  const std::string needle = "\"" + key + "\"";
  const std::size_t keyPos = json.find(needle);
  if (keyPos == std::string::npos) {
    return fallback;
  }
  const std::size_t colon = json.find(':', keyPos + needle.size());
  if (colon == std::string::npos) {
    return fallback;
  }
  const std::size_t start = json.find_first_of("-0123456789.", colon + 1);
  if (start == std::string::npos) {
    return fallback;
  }
  const std::size_t end = json.find_first_not_of("-0123456789.eE+", start);
  const std::string raw = json.substr(start, end == std::string::npos ? std::string::npos : end - start);
  char* parsedEnd = nullptr;
  const double value = std::strtod(raw.c_str(), &parsedEnd);
  return parsedEnd == raw.c_str() ? fallback : value;
}

std::string jsonObjectValue(const std::string& json, const std::string& key) {
  const std::string needle = "\"" + key + "\"";
  const std::size_t keyPos = json.find(needle);
  if (keyPos == std::string::npos) {
    return "";
  }
  const std::size_t colon = json.find(':', keyPos + needle.size());
  const std::size_t open = colon == std::string::npos ? std::string::npos : json.find('{', colon + 1);
  if (open == std::string::npos) {
    return "";
  }

  bool inString = false;
  bool escaped = false;
  int depth = 0;
  for (std::size_t index = open; index < json.size(); ++index) {
    const char ch = json[index];
    if (escaped) {
      escaped = false;
      continue;
    }
    if (inString && ch == '\\') {
      escaped = true;
      continue;
    }
    if (ch == '"') {
      inString = !inString;
      continue;
    }
    if (inString) {
      continue;
    }
    if (ch == '{') {
      ++depth;
    } else if (ch == '}') {
      --depth;
      if (depth == 0) {
        return json.substr(open, index - open + 1);
      }
    }
  }
  return "";
}

std::vector<Coordinate> coords3dByAtomIdValue(
    const std::string& json,
    const std::vector<std::string>& atomIds) {
  const std::string coordinatesObject = jsonObjectValue(json, "coords3dByAtomId");
  if (coordinatesObject.empty() || atomIds.empty()) {
    return {};
  }

  std::vector<Coordinate> coordinates;
  coordinates.reserve(atomIds.size());
  for (const std::string& atomId : atomIds) {
    const std::string atomObject = jsonObjectValue(coordinatesObject, atomId);
    if (atomObject.empty()) {
      return {};
    }
    const Coordinate coordinate{
        jsonDoubleValue(atomObject, "x", std::numeric_limits<double>::quiet_NaN()),
        jsonDoubleValue(atomObject, "y", std::numeric_limits<double>::quiet_NaN()),
        jsonDoubleValue(atomObject, "z", std::numeric_limits<double>::quiet_NaN())};
    if (!std::isfinite(coordinate.x) || !std::isfinite(coordinate.y) || !std::isfinite(coordinate.z)) {
      return {};
    }
    coordinates.push_back(coordinate);
  }
  return coordinates;
}

std::string requestId(const std::string& line) {
  const std::string id = jsonStringValue(line, "requestId");
  return id.empty() ? "sidecar-request" : id;
}

std::string responsePrefix(const std::string& id, const std::string& session) {
  std::string prefix = "{\"protocolVersion\":" + std::to_string(kProtocolVersion) +
                       ",\"requestId\":\"" + id + "\"";
  if (!session.empty()) {
    prefix += ",\"sessionId\":\"" + session + "\"";
  }
  prefix += ",\"type\":\"response\"";
  return prefix;
}

std::string coordinateJson(const Coordinate& coordinate) {
  std::ostringstream out;
  out << std::fixed << std::setprecision(4)
      << "{\"x\":" << coordinate.x
      << ",\"y\":" << coordinate.y
      << ",\"z\":" << coordinate.z << "}";
  return out.str();
}

std::string coordinatesByAtomJson(
    const std::vector<std::string>& atomIds,
    const std::vector<Coordinate>& coordinates) {
  std::ostringstream out;
  out << "{";
  for (std::size_t index = 0; index < atomIds.size() && index < coordinates.size(); ++index) {
    if (index > 0) {
      out << ",";
    }
    out << "\"" << jsonEscape(atomIds[index]) << "\":" << coordinateJson(coordinates[index]);
  }
  out << "}";
  return out.str();
}

std::string selectedAtomIdsJson(const std::vector<std::string>& atomIds, int index) {
  if (index < 0 || static_cast<std::size_t>(index) >= atomIds.size()) {
    return "[]";
  }
  return "[\"" + jsonEscape(atomIds[static_cast<std::size_t>(index)]) + "\"]";
}

std::vector<std::string> splitLines(const std::string& value) {
  std::vector<std::string> lines;
  std::string line;
  std::istringstream stream(value);
  while (std::getline(stream, line)) {
    if (!line.empty() && line.back() == '\r') {
      line.pop_back();
    }
    lines.push_back(line);
  }
  return lines;
}

int intField(const std::string& line, std::size_t start, std::size_t length, int fallback = 0) {
  if (start >= line.size()) {
    return fallback;
  }
  const std::string raw = line.substr(start, std::min(length, line.size() - start));
  char* parsedEnd = nullptr;
  const long value = std::strtol(raw.c_str(), &parsedEnd, 10);
  return parsedEnd == raw.c_str() ? fallback : static_cast<int>(value);
}

std::string stringField(const std::string& line, std::size_t start, std::size_t length) {
  if (start >= line.size()) {
    return "";
  }
  std::string raw = line.substr(start, std::min(length, line.size() - start));
  const std::size_t first = raw.find_first_not_of(" \t\r\n");
  if (first == std::string::npos) {
    return "";
  }
  const std::size_t last = raw.find_last_not_of(" \t\r\n");
  return raw.substr(first, last - first + 1);
}

double doubleField(const std::string& line, std::size_t start, std::size_t length, double fallback = 0.0) {
  const std::string raw = stringField(line, start, length);
  if (raw.empty()) {
    return fallback;
  }
  char* parsedEnd = nullptr;
  const double value = std::strtod(raw.c_str(), &parsedEnd);
  return parsedEnd == raw.c_str() ? fallback : value;
}

int molfileBondOrder(int order) {
  switch (order) {
    case 2:
      return 2;
    case 3:
      return 3;
    default:
      return 1;
  }
}

int chargeFromV2000AtomCode(int code) {
  switch (code) {
    case 1:
      return 3;
    case 2:
      return 2;
    case 3:
      return 1;
    case 5:
      return -1;
    case 6:
      return -2;
    case 7:
      return -3;
    default:
      return 0;
  }
}

MolfileGeometry parseMolfileGeometry(
    const std::string& molfile,
    const std::vector<std::string>& atomIds) {
  MolfileGeometry geometry;
  const std::vector<std::string> lines = splitLines(molfile);
  std::size_t countsIndex = std::string::npos;
  int atomCount = 0;
  int bondCount = 0;
  for (std::size_t index = 0; index < lines.size(); ++index) {
    // V2000 ONLY: the atom/bond blocks below are read as V2000 fixed columns. A V3000 counts line
    // carries 0 in these columns (real counts live in "M  V30 COUNTS"), so matching it here would
    // mis-read the file; createSession rejects V3000 up front, and this keeps the parser honest.
    if (lines[index].find("V2000") == std::string::npos) {
      continue;
    }
    atomCount = intField(lines[index], 0, 3);
    bondCount = intField(lines[index], 3, 3);
    if (atomCount > 0) {
      countsIndex = index;
      break;
    }
  }
  if (countsIndex == std::string::npos || atomCount <= 0) {
    return geometry;
  }
  geometry.formalCharges.resize(static_cast<std::size_t>(atomCount), 0);

  const std::size_t atomLineStart = countsIndex + 1;
  for (int atomIndex = 0; atomIndex < atomCount && atomLineStart + atomIndex < lines.size(); ++atomIndex) {
    const std::string& line = lines[atomLineStart + atomIndex];
    geometry.coordinates.push_back({
        doubleField(line, 0, 10),
        doubleField(line, 10, 10),
        doubleField(line, 20, 10)});
    const std::string element = stringField(line, 31, 3);
    geometry.elements.push_back(element.empty() ? "C" : element);
    geometry.formalCharges[static_cast<std::size_t>(atomIndex)] =
        chargeFromV2000AtomCode(intField(line, 36, 3, 0));
  }

  const std::size_t bondLineStart = atomLineStart + static_cast<std::size_t>(atomCount);
  for (int bondIndex = 0; bondIndex < bondCount && bondLineStart + bondIndex < lines.size(); ++bondIndex) {
    const std::string& line = lines[bondLineStart + bondIndex];
    const int from = intField(line, 0, 3) - 1;
    const int to = intField(line, 3, 3) - 1;
    if (from < 0 || to < 0 || from >= atomCount || to >= atomCount) {
      continue;
    }
    geometry.bonds.push_back({from, to, molfileBondOrder(intField(line, 6, 3, 1))});
  }

  bool chgLineSeen = false;
  for (std::size_t lineIndex = bondLineStart + static_cast<std::size_t>(bondCount);
       lineIndex < lines.size();
       ++lineIndex) {
    const std::string& line = lines[lineIndex];
    if (line.rfind("M  END", 0) == 0) {
      break;
    }
    if (line.rfind("M  CHG", 0) != 0) {
      continue;
    }
    if (!chgLineSeen) {
      std::fill(geometry.formalCharges.begin(), geometry.formalCharges.end(), 0);
      chgLineSeen = true;
    }
    std::istringstream fields(line.substr(6));
    int pairCount = 0;
    fields >> pairCount;
    for (int pairIndex = 0; pairIndex < pairCount; ++pairIndex) {
      int atomNumber = 0;
      int charge = 0;
      fields >> atomNumber >> charge;
      const int atomIndex = atomNumber - 1;
      if (atomIndex >= 0 && atomIndex < atomCount) {
        geometry.formalCharges[static_cast<std::size_t>(atomIndex)] = charge;
      }
    }
  }

  if (!atomIds.empty() && geometry.coordinates.size() > atomIds.size()) {
    geometry.coordinates.resize(atomIds.size());
    geometry.elements.resize(atomIds.size());
    geometry.formalCharges.resize(atomIds.size());
  }
  return geometry;
}

void emitOk(std::ostream& out, const std::string& id, const std::string& session, const std::string& result = "") {
  out << responsePrefix(id, session) << ",\"ok\":true";
  if (!result.empty()) {
    out << ",\"result\":" << result;
  }
  out << "}" << std::endl;
}

void emitError(std::ostream& out, const std::string& id, const std::string& session, const std::string& message) {
  out << responsePrefix(id, session)
            << ",\"ok\":false,\"error\":\"" << message << "\"}" << std::endl;
}

void emitReadyEvent(
    std::ostream& out,
    const std::string& id,
    const std::string& session,
    const std::vector<std::string>& atomIds,
    const std::vector<Coordinate>& coordinates) {
  out << "{\"protocolVersion\":" << kProtocolVersion
            << ",\"requestId\":\"" << id << ".event\",\"sessionId\":\"" << session
            << "\",\"type\":\"event\",\"eventType\":\"ready\","
            << "\"capabilities\":{\"headlessPhysics\":true,"
            << "\"worldSpaceDrag\":true,\"frontendRendering\":true,"
            << "\"autoOptimize\":true,\"forceField\":\"UFF\"},"
            << "\"coordinateRevision\":0,"
            << "\"coords3dByAtomId\":" << coordinatesByAtomJson(atomIds, coordinates) << "}"
            << std::endl;
}

void emitEvent(std::ostream& out, const std::string& id, const std::string& session, const std::string& eventType) {
  out << "{\"protocolVersion\":" << kProtocolVersion << ",\"requestId\":\"" << id
            << ".event\",\"sessionId\":\"" << session
            << "\",\"type\":\"event\",\"eventType\":\"" << eventType << "\"}" << std::endl;
}

void emitEnergyChanged(
    std::ostream& out,
    const std::string& id,
    const std::string& session,
    const ForceFieldReport& report) {
  out << "{\"protocolVersion\":" << kProtocolVersion << ",\"requestId\":\"" << id
            << ".event\",\"sessionId\":\"" << session
            << "\",\"type\":\"event\",\"eventType\":\"energyChanged\","
            << "\"energy\":" << jsonNumber(report.energy)
            << ",\"forceField\":" << forceFieldJson(report) << "}" << std::endl;
}

void emitCoordinatesChanged(
    std::ostream& out,
    const std::string& id,
    const std::string& session,
    unsigned int coordinateRevision,
    const std::vector<std::string>& atomIds,
    const std::vector<Coordinate>& coordinates,
    const std::string& reason) {
  out << "{\"protocolVersion\":" << kProtocolVersion << ",\"requestId\":\"" << id
            << ".event\",\"sessionId\":\"" << session
            << "\",\"type\":\"event\",\"eventType\":\"coordinatesChanged\","
            << "\"coordinateRevision\":" << coordinateRevision
            << ",\"reason\":\"" << jsonEscape(reason) << "\""
            << ",\"coords3dByAtomId\":" << coordinatesByAtomJson(atomIds, coordinates) << "}" << std::endl;
}

void emitCommit(
    std::ostream& out,
    const std::string& id,
    const std::string& session,
    unsigned int coordinateRevision,
    const std::string& graphSignature,
    const std::string& bondSignature,
    const std::vector<std::string>& atomIds,
    const std::vector<Coordinate>& coordinates,
    const ForceFieldReport& report) {
  out << responsePrefix(id, session)
            << ",\"ok\":true,\"result\":{\"sessionId\":\"" << session
            << "\",\"coords3dByAtomId\":" << coordinatesByAtomJson(atomIds, coordinates) << ","
            << "\"coordinateRevision\":" << coordinateRevision
            << ",\"graphSignature\":\"" << jsonEscape(graphSignature)
            << "\",\"bondSignature\":\"" << jsonEscape(bondSignature)
            << "\",\"engine\":{\"name\":\"" << kEngineName << "\",\"version\":\"" << kEngineVersion << "\","
            << "\"sourceCommit\":\"" << CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT << "\"},"
            << "\"forceField\":" << forceFieldJson(report) << ","
            << "\"warnings\":" << warningsJson(report) << "}}"
            << std::endl;
}

std::vector<Coordinate> defaultCoordinatesForAtoms(const std::vector<std::string>& atomIds) {
  std::vector<Coordinate> coordinates;
  coordinates.reserve(atomIds.size());
  for (std::size_t index = 0; index < atomIds.size(); ++index) {
    coordinates.push_back({
        static_cast<double>(index % 12) * 1.4,
        static_cast<double>(index / 12) * 1.2,
        (static_cast<int>(index % 5) - 2) * 0.08});
  }
  return coordinates;
}

std::vector<std::string> defaultElementsForAtoms(const std::vector<std::string>& atomIds) {
  return std::vector<std::string>(atomIds.size(), "C");
}

int atomIndexForId(const std::vector<std::string>& atomIds, const std::string& atomId) {
  for (std::size_t index = 0; index < atomIds.size(); ++index) {
    if (atomIds[index] == atomId) {
      return static_cast<int>(index);
    }
  }
  return -1;
}

Coordinate targetCoordinateFromRequest(const std::string& line, const Coordinate& fallback) {
  const std::string target = jsonObjectValue(line, "target");
  if (target.empty()) {
    return fallback;
  }
  const Coordinate coordinate{
      jsonDoubleValue(target, "x", fallback.x),
      jsonDoubleValue(target, "y", fallback.y),
      jsonDoubleValue(target, "z", fallback.z)};
  return std::isfinite(coordinate.x) && std::isfinite(coordinate.y) && std::isfinite(coordinate.z)
      ? coordinate
      : fallback;
}

bool allCoordinatesFinite(const std::vector<Coordinate>& coordinates) {
  for (const Coordinate& coordinate : coordinates) {
    if (!std::isfinite(coordinate.x) || !std::isfinite(coordinate.y) || !std::isfinite(coordinate.z)) {
      return false;
    }
  }
  return true;
}

void addDeterministicDepthJitter(std::vector<Coordinate>& coordinates) {
  bool hasDepth = false;
  for (const Coordinate& coordinate : coordinates) {
    if (std::fabs(coordinate.z) > 1.0e-6) {
      hasDepth = true;
      break;
    }
  }
  if (hasDepth) {
    return;
  }
  for (std::size_t index = 0; index < coordinates.size(); ++index) {
    coordinates[index].z = (static_cast<int>(index % 7) - 3) * 0.045;
  }
}

Coordinate centroidForIndices(
    const std::vector<Coordinate>& coordinates,
    const std::vector<int>& indices) {
  Coordinate centroid{0.0, 0.0, 0.0};
  if (indices.empty()) {
    return centroid;
  }
  for (const int index : indices) {
    const Coordinate& coordinate = coordinates[static_cast<std::size_t>(index)];
    centroid.x += coordinate.x;
    centroid.y += coordinate.y;
    centroid.z += coordinate.z;
  }
  const double scale = 1.0 / static_cast<double>(indices.size());
  centroid.x *= scale;
  centroid.y *= scale;
  centroid.z *= scale;
  return centroid;
}

void removeOptimizerRigidBodyDrift(
    const std::vector<Coordinate>& reference,
    std::vector<Coordinate>& coordinates,
    int draggedIndex,
    const Coordinate* draggedTarget) {
  if (reference.size() != coordinates.size() || coordinates.size() < 2) {
    if (draggedTarget != nullptr && draggedIndex >= 0 && static_cast<std::size_t>(draggedIndex) < coordinates.size()) {
      coordinates[static_cast<std::size_t>(draggedIndex)] = *draggedTarget;
    }
    return;
  }

  std::vector<int> fitIndices;
  fitIndices.reserve(coordinates.size());
  for (std::size_t index = 0; index < coordinates.size(); ++index) {
    if (static_cast<int>(index) != draggedIndex) {
      fitIndices.push_back(static_cast<int>(index));
    }
  }
  if (fitIndices.empty()) {
    if (draggedTarget != nullptr && draggedIndex >= 0 && static_cast<std::size_t>(draggedIndex) < coordinates.size()) {
      coordinates[static_cast<std::size_t>(draggedIndex)] = *draggedTarget;
    }
    return;
  }

  const Coordinate currCentroid = centroidForIndices(coordinates, fitIndices);
  const Coordinate refCentroid = centroidForIndices(reference, fitIndices);

  if (fitIndices.size() >= 3) {
    Eigen::Matrix3d covariance = Eigen::Matrix3d::Zero();
    for (const int index : fitIndices) {
      const Coordinate& current = coordinates[static_cast<std::size_t>(index)];
      const Coordinate& ref = reference[static_cast<std::size_t>(index)];
      const Eigen::Vector3d currentVector(
          current.x - currCentroid.x,
          current.y - currCentroid.y,
          current.z - currCentroid.z);
      const Eigen::Vector3d refVector(
          ref.x - refCentroid.x,
          ref.y - refCentroid.y,
          ref.z - refCentroid.z);
      covariance += currentVector * refVector.transpose();
    }
    const Eigen::JacobiSVD<Eigen::Matrix3d> svd(
        covariance,
        Eigen::ComputeFullU | Eigen::ComputeFullV);
    const Eigen::Matrix3d u = svd.matrixU();
    const Eigen::Matrix3d v = svd.matrixV();
    Eigen::Matrix3d handedness = Eigen::Matrix3d::Identity();
    if ((v * u.transpose()).determinant() < 0.0) {
      handedness(2, 2) = -1.0;
    }
    const Eigen::Matrix3d rotation = v * handedness * u.transpose();
    for (Coordinate& coordinate : coordinates) {
      const Eigen::Vector3d current(
          coordinate.x - currCentroid.x,
          coordinate.y - currCentroid.y,
          coordinate.z - currCentroid.z);
      const Eigen::Vector3d aligned = rotation * current +
          Eigen::Vector3d(refCentroid.x, refCentroid.y, refCentroid.z);
      coordinate.x = aligned.x();
      coordinate.y = aligned.y();
      coordinate.z = aligned.z();
    }
  } else
  {
    const double dx = refCentroid.x - currCentroid.x;
    const double dy = refCentroid.y - currCentroid.y;
    const double dz = refCentroid.z - currCentroid.z;
    for (Coordinate& coordinate : coordinates) {
      coordinate.x += dx;
      coordinate.y += dy;
      coordinate.z += dz;
    }
  }

  if (draggedTarget != nullptr && draggedIndex >= 0 && static_cast<std::size_t>(draggedIndex) < coordinates.size()) {
    coordinates[static_cast<std::size_t>(draggedIndex)] = *draggedTarget;
  }
}

std::vector<int> graphDistances(
    std::size_t atomCount,
    const std::vector<Bond>& bonds,
    int startIndex) {
  std::vector<int> distances(atomCount, std::numeric_limits<int>::max());
  if (startIndex < 0 || static_cast<std::size_t>(startIndex) >= atomCount) {
    return distances;
  }
  distances[static_cast<std::size_t>(startIndex)] = 0;
  bool changed = true;
  while (changed) {
    changed = false;
    for (const Bond& bond : bonds) {
      if (bond.from < 0 || bond.to < 0 ||
          static_cast<std::size_t>(bond.from) >= atomCount ||
          static_cast<std::size_t>(bond.to) >= atomCount) {
        continue;
      }
      const int fromDistance = distances[static_cast<std::size_t>(bond.from)];
      const int toDistance = distances[static_cast<std::size_t>(bond.to)];
      if (fromDistance != std::numeric_limits<int>::max() &&
          fromDistance + 1 < toDistance) {
        distances[static_cast<std::size_t>(bond.to)] = fromDistance + 1;
        changed = true;
      }
      if (toDistance != std::numeric_limits<int>::max() &&
          toDistance + 1 < fromDistance) {
        distances[static_cast<std::size_t>(bond.from)] = toDistance + 1;
        changed = true;
      }
    }
  }
  return distances;
}

double graphInfluence(int graphDistance, std::size_t index, int draggedIndex) {
  if (graphDistance == 0) {
    return 1.0;
  }
  if (graphDistance == 1) {
    return 0.42;
  }
  if (graphDistance == 2) {
    return 0.18;
  }
  if (graphDistance == 3) {
    return 0.075;
  }
  if (graphDistance != std::numeric_limits<int>::max()) {
    return 0.025;
  }
  const int fallbackDistance = std::abs(static_cast<int>(index) - draggedIndex);
  return 0.08 / static_cast<double>(fallbackDistance + 1);
}

void applyProtocolScoutDrag(
    std::vector<Coordinate>& coordinates,
    const std::vector<Bond>& bonds,
    int draggedIndex,
    double dx,
    double dy) {
  if (draggedIndex < 0 || static_cast<std::size_t>(draggedIndex) >= coordinates.size()) {
    return;
  }
  const double moveX = dx;
  const double moveY = dy;
  const std::vector<int> distances = graphDistances(coordinates.size(), bonds, draggedIndex);
  for (std::size_t index = 0; index < coordinates.size(); ++index) {
    const double influence = graphInfluence(distances[index], index, draggedIndex);
    coordinates[index].x += moveX * influence;
    coordinates[index].y += moveY * influence;
    coordinates[index].z += 0.003 * influence;
  }
}

double coordinateDistance(const Coordinate& a, const Coordinate& b) {
  const double dx = a.x - b.x;
  const double dy = a.y - b.y;
  const double dz = a.z - b.z;
  return std::sqrt(dx * dx + dy * dy + dz * dz);
}

double radiusOfGyration(const std::vector<Coordinate>& coordinates) {
  if (coordinates.empty()) {
    return 0.0;
  }
  Coordinate center{0.0, 0.0, 0.0};
  for (const Coordinate& coordinate : coordinates) {
    center.x += coordinate.x;
    center.y += coordinate.y;
    center.z += coordinate.z;
  }
  const double count = static_cast<double>(coordinates.size());
  center.x /= count;
  center.y /= count;
  center.z /= count;

  double sumSquared = 0.0;
  for (const Coordinate& coordinate : coordinates) {
    const double dx = coordinate.x - center.x;
    const double dy = coordinate.y - center.y;
    const double dz = coordinate.z - center.z;
    sumSquared += dx * dx + dy * dy + dz * dz;
  }
  return std::sqrt(sumSquared / count);
}

std::vector<double> bondLengths(
    const std::vector<Coordinate>& coordinates,
    const std::vector<Bond>& bonds) {
  std::vector<double> lengths;
  lengths.reserve(bonds.size());
  for (const Bond& bond : bonds) {
    if (bond.from < 0 || bond.to < 0 ||
        static_cast<std::size_t>(bond.from) >= coordinates.size() ||
        static_cast<std::size_t>(bond.to) >= coordinates.size()) {
      lengths.push_back(0.0);
      continue;
    }
    lengths.push_back(coordinateDistance(
        coordinates[static_cast<std::size_t>(bond.from)],
        coordinates[static_cast<std::size_t>(bond.to)]));
  }
  return lengths;
}

double maxBondStretch(
    const std::vector<Coordinate>& coordinates,
    const std::vector<Bond>& bonds,
    const std::vector<double>& restLengths) {
  double maxStretch = 1.0;
  for (std::size_t bondIndex = 0; bondIndex < bonds.size(); ++bondIndex) {
    const Bond& bond = bonds[bondIndex];
    if (bond.from < 0 || bond.to < 0 ||
        static_cast<std::size_t>(bond.from) >= coordinates.size() ||
        static_cast<std::size_t>(bond.to) >= coordinates.size()) {
      continue;
    }
    const double restLength = bondIndex < restLengths.size() ? restLengths[bondIndex] : 0.0;
    if (restLength <= 0.001) {
      continue;
    }
    const double currentLength = coordinateDistance(
        coordinates[static_cast<std::size_t>(bond.from)],
        coordinates[static_cast<std::size_t>(bond.to)]);
    maxStretch = std::max(maxStretch, currentLength / restLength);
  }
  return maxStretch;
}

double minBondCompression(
    const std::vector<Coordinate>& coordinates,
    const std::vector<Bond>& bonds,
    const std::vector<double>& restLengths) {
  double minCompression = 1.0;
  for (std::size_t bondIndex = 0; bondIndex < bonds.size(); ++bondIndex) {
    const Bond& bond = bonds[bondIndex];
    if (bond.from < 0 || bond.to < 0 ||
        static_cast<std::size_t>(bond.from) >= coordinates.size() ||
        static_cast<std::size_t>(bond.to) >= coordinates.size()) {
      continue;
    }
    const double restLength = bondIndex < restLengths.size() ? restLengths[bondIndex] : 0.0;
    if (restLength <= 0.001) {
      continue;
    }
    const double currentLength = coordinateDistance(
        coordinates[static_cast<std::size_t>(bond.from)],
        coordinates[static_cast<std::size_t>(bond.to)]);
    minCompression = std::min(minCompression, currentLength / restLength);
  }
  return minCompression;
}

double maxAnchoredAtomMovement(
    const std::vector<Coordinate>& before,
    const std::vector<Coordinate>& after,
    const std::vector<bool>& mobileAtoms) {
  double maxMovement = 0.0;
  const std::size_t count = std::min(before.size(), after.size());
  for (std::size_t index = 0; index < count; ++index) {
    if (index < mobileAtoms.size() && mobileAtoms[index]) {
      continue;
    }
    maxMovement = std::max(maxMovement, coordinateDistance(before[index], after[index]));
  }
  return maxMovement;
}

bool isHydrogenElement(const std::string& element) {
  return element == "H" || element == "D" || element == "T";
}

// The shape the molecule had before the current pull: the drag's reference coordinates, taken at
// beginDrag. A step that starts from a reset optimizer is measured against it as well as against the
// shape the step started from, to tell a recovery from the pull apart from a collapse
// (collapseIsStretchRecovery).
// It is not where `restLengths` come from. Those are the bond lengths of the session's seed coordinates
// (the drawing as sent, at about 1.45 A a bond), neither this shape's lengths nor the force field's
// equilibrium lengths: a hydrogen drawn with the bond tool seeds its bond near 1.45 A, where UFF puts an
// X-H bond near 1.0-1.1 A.
// It is built once per request (a drag frame, or the settle) with what stays the same for every step
// of the pull, so that the O(n^2) checks of each step (foldsAgainstPrePullShape,
// prePullRadiusCreditingDragFolds) read it instead of comparing element strings or rebuilding the bond
// graph inside their loops: which atoms are heavy (not H, D or T), each atom's bonded atoms, and the
// shape's radius of gyration. `usable` is false when the shape cannot be measured (elements missing, or
// a coordinate that is not finite); no recovery is let through then.
struct PrePullShape {
  PrePullShape(
      const std::vector<Coordinate>& shapeCoordinates,
      const std::vector<std::string>& elements,
      const std::vector<Bond>& bonds)
      : coordinates(shapeCoordinates),
        heavy(shapeCoordinates.size(), false),
        neighbors(shapeCoordinates.size()) {
    const std::size_t atomCount = shapeCoordinates.size();
    if (elements.size() < atomCount || !allCoordinatesFinite(shapeCoordinates)) {
      return;
    }
    for (std::size_t index = 0; index < atomCount; ++index) {
      heavy[index] = !isHydrogenElement(elements[index]);
    }
    for (const Bond& bond : bonds) {
      if (bond.from < 0 || bond.to < 0 ||
          static_cast<std::size_t>(bond.from) >= atomCount ||
          static_cast<std::size_t>(bond.to) >= atomCount) {
        continue;
      }
      neighbors[static_cast<std::size_t>(bond.from)].push_back(static_cast<std::size_t>(bond.to));
      neighbors[static_cast<std::size_t>(bond.to)].push_back(static_cast<std::size_t>(bond.from));
    }
    radius = radiusOfGyration(shapeCoordinates);
    usable = true;
  }

  const std::vector<Coordinate>& coordinates;
  std::vector<bool> heavy;
  std::vector<std::vector<std::size_t>> neighbors;
  double radius = 0.0;
  bool usable = false;
};

// How stretched the bonds are as a whole, against their seed lengths (restLengths): the sum over bonds
// of the longer of each bond's length and its seed length, over the sum of the seed lengths. It is 1
// when no bond is longer than its seed length. A bond shorter than its seed length counts at its seed
// length, so compressing a bond never lowers it.
double bondStretchScale(
    const std::vector<Coordinate>& coordinates,
    const std::vector<Bond>& bonds,
    const std::vector<double>& restLengths) {
  double stretchedSum = 0.0;
  double restSum = 0.0;
  for (std::size_t bondIndex = 0; bondIndex < bonds.size(); ++bondIndex) {
    const Bond& bond = bonds[bondIndex];
    if (bond.from < 0 || bond.to < 0 ||
        static_cast<std::size_t>(bond.from) >= coordinates.size() ||
        static_cast<std::size_t>(bond.to) >= coordinates.size()) {
      continue;
    }
    const double restLength = bondIndex < restLengths.size() ? restLengths[bondIndex] : 0.0;
    if (restLength <= 0.001) {
      continue;
    }
    const double currentLength = coordinateDistance(
        coordinates[static_cast<std::size_t>(bond.from)],
        coordinates[static_cast<std::size_t>(bond.to)]);
    stretchedSum += std::max(currentLength, restLength);
    restSum += restLength;
  }
  return restSum > 0.0 ? stretchedSum / restSum : 1.0;
}

// The shortest a bond may end in a step let through as a recovery from a pull, as a fraction of the
// shorter of its seed length and its length before the pull. The length before the pull is where the
// force field had relaxed the bond, so a bond going back to its natural length clears the floor even
// when its seed length is far longer (an X-H bond, natural near 0.68-0.76 of its seed length). A bond
// that starts the step below its floor may end below it too, but no shorter than it started.
constexpr double kRecoveryMinBondCompression = 0.75;

// In a step let through only thanks to a recovery chance, two heavy atoms bonded to the same atom (a
// 1-3 pair) may end at most this many angstroms closer than the same two atoms were before the pull
// (foldsAgainstPrePullShape). A recovery may bend angles on the way back: closing a 109.5 degree angle
// between 1.5 A bonds to 90 degrees brings its end atoms 0.33 A closer, and closing it to about 80
// degrees brings them 0.5 A closer. An atom that folds onto another, or passes through it, comes far
// closer: the steps this refuses in a pull of propyne's middle carbon would have taken its end
// carbons from 2.67 A apart before the pull to 1.26-1.44 A. Heavy atoms further apart in the bond
// graph are held to this margin only down to kRecoveryContactFloorAngstroms.
constexpr double kRecoveryNonbondedMarginAngstroms = 0.5;

// Two heavy atoms that share neither a bond nor a bonded atom (three or more bonds apart, or not
// connected) may end a recovery step as close as the smaller of their distance before the pull less
// kRecoveryNonbondedMarginAngstroms and this many angstroms (foldsAgainstPrePullShape). Turning about a
// bond moves such a pair much further than bending an angle moves a 1-3 pair: anti to gauche takes
// butane's end carbons from 3.84 A to about 3.1 A. Measured on native builds in a direction sweep (every
// heavy atom pulled 4 A along each of the 26 directions of a cube, both drag modes, as
// smoke-engine3d-hard-pull.mjs pulls) of butane, pentane, hexane, cyclohexane and diethyl ether drawn
// as heavy atoms, and butane with its hydrogens drawn in:
//  - held to the 0.5 A margin alone, ordinary turns were refused: the settle was refused in 23 of
//    butane's 208 pulls, 16 of pentane's 260, 16 of hexane's 312 and 29 of diethyl ether's 260,
//    against 2, 0, 0 and 0 with this floor (butane's 2 are refused by a 1-3 pair);
//  - real conformers keep such pairs further apart. Relaxed by the engine's UFF, heavy atoms only:
//    gauche butane 3.11 A, syn-pentane (seeded g+g-, relaxed to dihedrals of -84 and 84 degrees)
//    3.23 A from C1 to C5, cyclohexane 2.92 A across the ring as a chair and 2.79 A as a twist-boat;
//  - with no contact floor, the closest such pair at the end of any recovery step in the sweep was
//    2.61 A apart (opening), and no step that brought one closer ended under 2.50 A: 566 steps there,
//    1736 more in 2-6 A pulls of pentane, hexane, 2-methylpentane, methylcyclohexane and butane, and
//    75 after drags of a carbon onto or past another three to five bonds away in pentane, hexane or
//    cyclohexane, where in every step the closest such pair moved apart. UFF's van der Waals term
//    pushes these pairs apart, so the floor is a backstop: it refused no step in any of these pulls;
//  - the same pulls of the sweep fail for every floor from 0 to 2.6 A; from 2.65 A diethyl ether (C-O
//    bonds, so shorter 1-4 contacts) loses pulls, and from 2.75 A butane does.
// 2.3 A sits below all of these and well above two atoms on top of each other (a C-C bond is 1.54 A).
// A pair closer than 2.8 A before the pull keeps the lower floor of its own distance less 0.5 A.
constexpr double kRecoveryContactFloorAngstroms = 2.3;

// True when a step from `before` to `after` folds the molecule against the shape before the pull:
// some two heavy atoms that share no bond end below their floor, and closer than they started the step.
// Each pair has its own floor, by how the two are bonded:
//  - bonded to the same atom (a 1-3 pair): their distance before the pull less
//    kRecoveryNonbondedMarginAngstroms;
//  - any other two: the smaller of that and kRecoveryContactFloorAngstroms.
// A pair that the pull itself already brought below its floor may stay below it while the step moves
// it apart, so a recovery can open a fold the drag frames made; no such step may make a fold or
// deepen one.
// A 1-3 pair is held to its distance, not to its angle. After a hard pull a recovery step often
// shortens a stretched bond faster than it opens the angle the drag closed, so the pair comes closer
// while its angle opens, and the step is refused. That keeps the settle of a pull of propyne's middle
// carbon refused (its end carbons from 1.61 to 1.43 A, the angle at the middle carbon from 28.5 to 64
// degrees, continuous drag), and refuses the same kind of step in pulls of isopropanol and butane:
// isopropanol's C1 and C3 from 1.98 to 1.41 A, the angle at C2 from 27.0 to 56.3 degrees (continuous
// drag of C3 along (1,-1,0)). Measured by the angle instead (the pair's distance at its bond lengths
// before the pull), every butane pull of the sweep relaxes, and every isopropanol pull but one whose
// settle the guard accepted before any recovery existed, but propyne's settle relaxes to a straight
// line.
// Hydrogens are left out because, held to the same rule, they refuse ordinary recoveries. Measured on
// native builds with smoke-engine3d-hard-pull.mjs, in its outward pulls of ethanol and ethylamine with
// every hydrogen drawn in (both drag modes):
//  - with hydrogens in, the settle of 44 of the 76 hard pulls was refused as a collapse, and the
//    molecule stayed stretched (bonds up to 1.87x relaxed), the failure this recovery exists to fix;
//  - with heavy atoms only, every one of the 60 steps that reached this check passed it, and every
//    settle relaxed. In 42 of those steps some hydrogen pair ends more than 0.5 A closer than before
//    the pull: 81 pairs of hydrogens on different atoms (0.50-1.32 A closer, still 1.96-3.52 A apart),
//    21 pairs of a heavy atom and a hydrogen (0.52-0.82 A closer, 1.45-2.92 A apart), and 29 pairs of
//    hydrogens on one atom, which the drag frames had already pressed together (0.49-1.51 A apart when
//    the step starts, 0.41-1.49 A after it; the original guard accepts such frames).
// The cost: a step let through by a recovery chance is not checked for a hydrogen coming down onto an
// atom it is not bonded to; only the hydrogen's own bond is checked, by the recovery's bond floor and
// by the guard's bond checks.
// It fails closed: shapes of different sizes, or a shape before the pull that cannot be measured
// (PrePullShape::usable), count as a fold, and so does a distance that is not a number, so a step is
// never let through on data that cannot be measured. One pass over the pairs, O(n^2), reading each
// pair's distance before the pull from that shape directly, and which atoms are heavy and bonded from
// the PrePullShape built once for the request.
bool foldsAgainstPrePullShape(
    const std::vector<Coordinate>& before,
    const std::vector<Coordinate>& after,
    const PrePullShape& prePull) {
  const std::vector<Coordinate>& prePullCoordinates = prePull.coordinates;
  const std::size_t atomCount = after.size();
  if (!prePull.usable || before.size() != atomCount || prePullCoordinates.size() != atomCount) {
    return true;
  }
  // How each atom j relates to the heavy atom i of the outer loop, marked from i's bonds before its
  // pairs are read and cleared after: bonded to i, bonded to an atom bonded to i (a 1-3 pair), or
  // neither. Marking and clearing cost the degrees of i's neighbours, O(n + bonds * degree) in all.
  constexpr unsigned char kFartherPair = 0;
  constexpr unsigned char kSharedNeighborPair = 1;
  constexpr unsigned char kBondedPair = 2;
  std::vector<unsigned char> pairClass(atomCount, kFartherPair);
  for (std::size_t i = 0; i < atomCount; ++i) {
    if (!prePull.heavy[i]) {
      continue;
    }
    for (const std::size_t neighbor : prePull.neighbors[i]) {
      for (const std::size_t second : prePull.neighbors[neighbor]) {
        if (second != i) {
          pairClass[second] = kSharedNeighborPair;
        }
      }
    }
    // Bonded wins over a shared neighbour (two atoms of a three-membered ring are both).
    for (const std::size_t neighbor : prePull.neighbors[i]) {
      pairClass[neighbor] = kBondedPair;
    }
    for (std::size_t j = i + 1; j < atomCount; ++j) {
      if (!prePull.heavy[j] || pairClass[j] == kBondedPair) {
        continue;
      }
      const double relativeFloor =
          coordinateDistance(prePullCoordinates[i], prePullCoordinates[j]) - kRecoveryNonbondedMarginAngstroms;
      const double floorDistance = pairClass[j] == kSharedNeighborPair
          ? relativeFloor
          : std::min(relativeFloor, kRecoveryContactFloorAngstroms);
      const double afterDistance = coordinateDistance(after[i], after[j]);
      // Negated comparisons, so a distance that is not a number counts as below the floor and closer.
      if (!(afterDistance >= floorDistance) && !(afterDistance >= coordinateDistance(before[i], before[j]))) {
        return true;
      }
    }
    for (const std::size_t neighbor : prePull.neighbors[i]) {
      pairClass[neighbor] = kFartherPair;
      for (const std::size_t second : prePull.neighbors[neighbor]) {
        pairClass[second] = kFartherPair;
      }
    }
  }
  return false;
}

// The radius of gyration a recovery step is measured against (collapseIsStretchRecovery): the shape
// before the pull, less the folds the drag frames have made among heavy atoms and the recovery has not
// yet undone. Each pair of heavy atoms counts at the shorter of its distance before the pull and its
// distance where the step starts. A pair that the pull pressed together therefore counts as close as
// it is now, and a pair that the pull stretched counts at its length before the pull. Every pair
// with a hydrogen counts at its distance before the pull. A radius of gyration squared is the sum of
// its pairs' squared distances over n^2, so this is sqrt(prePullRadius^2 - deficit / n^2), where the
// deficit is the sum, over the heavy pairs that start the step closer than before the pull, of how much
// their squared distance has dropped. The pre-pull pair sum is n^2 * prePullRadius^2, kept in the
// PrePullShape, so the loop reads only heavy pairs. With no heavy pair closer than before the pull, the
// deficit is 0 and this is prePullRadius exactly.
// Why: the drag frames are accepted by the guard as they always were, and a hard pull can fold the
// molecule while it stretches the bonds. The two atoms bonded to the pulled one trail behind it and
// close the angle between them. A recovery first brings the bonds back and opens such an angle more
// slowly, because a force field's angle term pushes weakly near 0 degrees. The molecule is therefore
// smaller than before the pull partway through a recovery, and measured against the whole pre-pull
// radius such a step was refused. Measured on native builds, 4 A pulls of the middle carbon of
// ethanol drawn without hydrogens (CCO), seeded as the app seeds it:
//  - pulled along +x (deterministic drag), the drag frames take C1-O3 from 2.38 A apart to 0.83 A
//    (C-C-O about 17 degrees). The first settle step brings the bonds from 2.83 and 2.84 A back to
//    1.46 and 1.35 A and opens C1-O3 to 1.53 A, but ends at radius 0.837 A, under 0.82 of the
//    pre-pull 1.049 A (0.860), because the angle is still about 66 degrees. Its 3-iteration retry
//    shrinks the bonds before the angle opens, so it takes C1-O3 from 0.83 to 0.77 A and the fold
//    check refuses it. The settle stopped there, C1 and O3 0.83 A apart. Two other directions failed
//    the same way (radius 0.859 and 0.856 A against 0.860; C1-O3 left 1.25 and 1.10 A apart). Here
//    the radius is 0.740 A, so the floor is 0.607 A, and the first step is let through; the settle
//    then ends with C1-O3 2.37 A apart;
//  - for isopropanol (CC(C)O) pulled at its middle carbon along +x (continuous drag), the drag frames
//    stretch the bonds to 2.17-2.92 A and fold C1-O4 and C3-O4 to 0.92 and 1.04 A apart, so the
//    molecule starts the step at radius 1.240 A, under the pre-pull 1.277 A, and no step counted as a
//    recovery. This radius is 0.879 A.
// The fold check (foldsAgainstPrePullShape) holds every pair of heavy atoms to its own floor.
// Lowering the radius floor for heavy pairs therefore lets through no step that brings two heavy atoms
// closer while they are below their floor. Hydrogens are outside the fold check, so for them this
// radius is the only check on the whole shape, and they earn no credit. With the credit for every
// pair, a sweep of 4 A pulls of methanol drawn with its hydrogens (CO, 26 directions, both drag modes)
// let through 27 steps that only the hydrogens' credit allowed, and none was needed: the settles all
// relax without them. One took the two hydrogens on the carbon from 0.536 A to 0.080 A apart. Later
// passes of the same settles part such hydrogens again: with the credit or without it, every settle of
// that sweep ends with any two atoms bonded to one atom at least 1.4 A apart, but for the two pulls
// whose drag frames press two hydrogens on the carbon to 0.10-0.13 A apart, which the guard accepted
// before any recovery existed and which end 0.01 A apart either way. So the outcome does not show the
// credit; leaving hydrogens out rests on the argument above.
// The credit is taken afresh from the shape each step starts from, so it shrinks as the recovery
// reopens what the pull folded. It fails closed: a shape before the pull that cannot be measured
// (PrePullShape::usable), or a distance that is not a number, earns no credit.
double prePullRadiusCreditingDragFolds(
    const std::vector<Coordinate>& before,
    const PrePullShape& prePull) {
  const std::vector<Coordinate>& prePullCoordinates = prePull.coordinates;
  const std::size_t atomCount = prePullCoordinates.size();
  if (!prePull.usable || before.size() != atomCount) {
    return prePull.radius;
  }
  double deficit = 0.0;
  for (std::size_t i = 0; i < atomCount; ++i) {
    if (!prePull.heavy[i]) {
      continue;
    }
    for (std::size_t j = i + 1; j < atomCount; ++j) {
      if (!prePull.heavy[j]) {
        continue;
      }
      const double prePullDistance = coordinateDistance(prePullCoordinates[i], prePullCoordinates[j]);
      const double startDistance = coordinateDistance(before[i], before[j]);
      if (startDistance < prePullDistance) {
        deficit += prePullDistance * prePullDistance - startDistance * startDistance;
      }
    }
  }
  if (!(deficit > 0.0)) {
    return prePull.radius;
  }
  const double count = static_cast<double>(atomCount);
  return std::sqrt(std::max(0.0, prePull.radius * prePull.radius - deficit / (count * count)));
}

// The collapse check measures a step against the shape the step started from. After a pull that shape
// is stretched: its bonds are longer than they were, so the molecule is larger than it was before the
// pull, and a step that brings the bonds back shrinks it faster than the check allows. Measured that
// way, every relaxation step after a hard pull of a small molecule (ethanol) is refused, and the
// molecule stays stretched. Such a step is a recovery, not a collapse, when all of these hold:
//  - prePull, the shape before the pull, is given;
//  - the step brings the bonds back: the bond stretch scale falls, no bond ends more stretched than the
//    most stretched bond started, and no bond ends shorter than its floor (kRecoveryMinBondCompression)
//    unless it started the step shorter and did not get shorter;
//  - the pre-pull radius, less the heavy-atom folds the drag frames made
//    (prePullRadiusCreditingDragFolds), is smaller than the radius the step started from, and the
//    molecule ends at least 0.82 of it: the collapse check's own margin, measured against the shape
//    before the pull instead of the stretched one;
//  - nothing folds: no two heavy atoms that share no bond end below their floor (two bonded to the
//    same atom: kRecoveryNonbondedMarginAngstroms closer than the same two were before the pull; any
//    other two: no closer than the smaller of that and kRecoveryContactFloorAngstroms), unless they
//    started the step below it and end no closer than they started (foldsAgainstPrePullShape).
// It fails closed: a shape before the pull of another size, or one that cannot be measured
// (PrePullShape::usable), is no recovery, and every comparison is written so that a value that is not
// a number refuses.
// The checks are ordered cheapest first; the last two are O(n^2). Only a step the collapse check
// refuses comes here, so none of this runs for a step the guard accepted before.
bool collapseIsStretchRecovery(
    const std::vector<Coordinate>& before,
    const std::vector<Coordinate>& after,
    const std::vector<Bond>& bonds,
    const std::vector<double>& restLengths,
    double beforeRadius,
    double afterRadius,
    const PrePullShape* prePull) {
  if (prePull == nullptr || !prePull->usable || prePull->coordinates.size() != after.size() ||
      before.size() != after.size()) {
    return false;
  }
  const std::vector<Coordinate>& prePullCoordinates = prePull->coordinates;
  if (!(bondStretchScale(after, bonds, restLengths) < bondStretchScale(before, bonds, restLengths))) {
    return false;
  }
  if (!(maxBondStretch(after, bonds, restLengths) <= maxBondStretch(before, bonds, restLengths))) {
    return false;
  }
  for (std::size_t bondIndex = 0; bondIndex < bonds.size(); ++bondIndex) {
    const Bond& bond = bonds[bondIndex];
    if (bond.from < 0 || bond.to < 0 ||
        static_cast<std::size_t>(bond.from) >= after.size() ||
        static_cast<std::size_t>(bond.to) >= after.size()) {
      continue;
    }
    const double seedLength = bondIndex < restLengths.size() ? restLengths[bondIndex] : 0.0;
    if (seedLength <= 0.001) {
      continue;
    }
    const std::size_t from = static_cast<std::size_t>(bond.from);
    const std::size_t to = static_cast<std::size_t>(bond.to);
    const double prePullLength = coordinateDistance(prePullCoordinates[from], prePullCoordinates[to]);
    const double floorLength = kRecoveryMinBondCompression * std::min(seedLength, prePullLength);
    const double afterLength = coordinateDistance(after[from], after[to]);
    if (!(afterLength >= floorLength) && !(afterLength >= coordinateDistance(before[from], before[to]))) {
      return false;
    }
  }
  const double prePullRadius = prePullRadiusCreditingDragFolds(before, *prePull);
  if (!(prePullRadius < beforeRadius) || !(afterRadius >= prePullRadius * 0.82)) {
    return false;
  }
  return !foldsAgainstPrePullShape(before, after, *prePull);
}

// prePull is the shape before the current pull, or null (the default). Only the collapse check reads
// it, and only to let a recovery from the pull through (collapseIsStretchRecovery); with null every
// check is measured against `before` alone, exactly as before prePull existed.
bool geometryChangeIsUnsafe(
    const std::vector<Coordinate>& before,
    const std::vector<Coordinate>& after,
    const std::vector<Bond>& bonds,
    const std::vector<double>& restLengths,
    const std::vector<bool>& mobileAtoms,
    std::string& reason,
    const PrePullShape* prePull = nullptr) {
  if (before.size() != after.size()) {
    reason = "Rejected UFF step because atom coordinates changed shape.";
    return true;
  }
  for (const Coordinate& coordinate : after) {
    if (!std::isfinite(coordinate.x) || !std::isfinite(coordinate.y) || !std::isfinite(coordinate.z)) {
      reason = "Rejected UFF step because it produced non-finite coordinates.";
      return true;
    }
  }

  const double beforeRadius = radiusOfGyration(before);
  const double afterRadius = radiusOfGyration(after);
  if (beforeRadius > 1.0 && afterRadius < beforeRadius * 0.82 &&
      !collapseIsStretchRecovery(before, after, bonds, restLengths, beforeRadius, afterRadius, prePull)) {
    reason = "Rejected UFF step because it collapsed the molecule too quickly.";
    return true;
  }

  const double maxAnchoredMove = maxAnchoredAtomMovement(before, after, mobileAtoms);
  if (maxAnchoredMove > 0.05) {
    reason = "Rejected UFF step because anchored atoms moved.";
    return true;
  }

  const double maxStretch = maxBondStretch(after, bonds, restLengths);
  const double beforeMaxStretch = maxBondStretch(before, bonds, restLengths);
  const double maxAllowedStretch = std::max(3.0, beforeMaxStretch * 1.08);
  if (maxStretch > maxAllowedStretch) {
    reason = "Rejected UFF step because a bond stretched too far.";
    return true;
  }

  const double minCompression = minBondCompression(after, bonds, restLengths);
  const double beforeMinCompression = minBondCompression(before, bonds, restLengths);
  const double minAllowedCompression = std::min(0.35, beforeMinCompression * 0.92);
  if (minCompression < minAllowedCompression) {
    reason = "Rejected UFF step because bonded atoms collapsed together.";
    return true;
  }

  return false;
}

bool hasMobileAtoms(const std::vector<bool>& mobileAtoms) {
  for (const bool mobile : mobileAtoms) {
    if (mobile) {
      return true;
    }
  }
  return false;
}

std::vector<bool> allAtomsMobile(std::size_t atomCount) {
  return std::vector<bool>(atomCount, true);
}

std::vector<bool> allAtomsMobileExcept(std::size_t atomCount, int frozenAtomIndex) {
  std::vector<bool> mobileAtoms(atomCount, true);
  if (frozenAtomIndex >= 0 && static_cast<std::size_t>(frozenAtomIndex) < atomCount) {
    mobileAtoms[static_cast<std::size_t>(frozenAtomIndex)] = false;
  }
  return mobileAtoms;
}

std::vector<bool> localDragMobileAtoms(
    std::size_t atomCount,
    const std::vector<Bond>& bonds,
    int draggedIndex,
    int maxGraphDistance,
    bool includeDraggedAtom) {
  if (draggedIndex < 0 || static_cast<std::size_t>(draggedIndex) >= atomCount) {
    return allAtomsMobile(atomCount);
  }
  if (atomCount <= 12) {
    return includeDraggedAtom ? allAtomsMobile(atomCount) : allAtomsMobileExcept(atomCount, draggedIndex);
  }

  const std::vector<int> distances = graphDistances(atomCount, bonds, draggedIndex);
  std::vector<bool> mobileAtoms(atomCount, false);
  std::size_t mobileCount = 0;
  for (std::size_t index = 0; index < atomCount; ++index) {
    if (static_cast<int>(index) == draggedIndex) {
      mobileAtoms[index] = includeDraggedAtom;
      if (includeDraggedAtom) {
        ++mobileCount;
      }
      continue;
    }
    if (distances[index] != std::numeric_limits<int>::max() &&
        distances[index] <= maxGraphDistance) {
      mobileAtoms[index] = true;
      ++mobileCount;
    }
  }

  const std::size_t fixedCount = atomCount > mobileCount
      ? atomCount - mobileCount
      : 0;
  if (mobileCount < 2 || fixedCount < 3) {
    return includeDraggedAtom ? allAtomsMobile(atomCount) : allAtomsMobileExcept(atomCount, draggedIndex);
  }
  return mobileAtoms;
}

void clampDraggedAtomToBondReach(
    std::vector<Coordinate>& coordinates,
    const std::vector<Bond>& bonds,
    const std::vector<double>& restLengths,
    int draggedIndex,
    std::size_t passes,
    double stretchMultiplier,
    double minimumMaxLength) {
  if (draggedIndex < 0 || static_cast<std::size_t>(draggedIndex) >= coordinates.size()) {
    return;
  }

  Coordinate& dragged = coordinates[static_cast<std::size_t>(draggedIndex)];
  for (std::size_t pass = 0; pass < passes; ++pass) {
    for (std::size_t bondIndex = 0; bondIndex < bonds.size(); ++bondIndex) {
      const Bond& bond = bonds[bondIndex];
      if (bond.from != draggedIndex && bond.to != draggedIndex) {
        continue;
      }

      const int neighborIndex = bond.from == draggedIndex ? bond.to : bond.from;
      if (neighborIndex < 0 || static_cast<std::size_t>(neighborIndex) >= coordinates.size()) {
        continue;
      }

      const Coordinate& neighbor = coordinates[static_cast<std::size_t>(neighborIndex)];
      const double dx = dragged.x - neighbor.x;
      const double dy = dragged.y - neighbor.y;
      const double dz = dragged.z - neighbor.z;
      const double currentLength = std::sqrt(dx * dx + dy * dy + dz * dz);
      if (currentLength <= 0.001) {
        continue;
      }

      const double restLength = bondIndex < restLengths.size() ? restLengths[bondIndex] : 1.45;
      const double maxLength = std::max(minimumMaxLength, restLength * stretchMultiplier);
      if (currentLength <= maxLength) {
        continue;
      }

      const double scale = maxLength / currentLength;
      dragged.x = neighbor.x + dx * scale;
      dragged.y = neighbor.y + dy * scale;
      dragged.z = neighbor.z + dz * scale;
    }
  }
}

// Dev/benchmark instrumentation. Off by default so the product pays nothing: timing lines are
// written to the diagnostics stream (takeDiagnostics; never mixed into the protocol lines) only
// when CHEMDRAFT_ENGINE3D_TIMING is set, and the headless smoke sets it. CHEMDRAFT_ENGINE3D_NO_REUSE forces a force-field rebuild per
// optimize (the pre-reuse behavior) so the two can be A/B timed.
//
// `defaultWhenUnset` lets a flag ship ON as the product default while keeping an explicit
// `=0`/`=false` debug escape hatch: continuous drag uses this so the buttery elastic path is
// the default without a UI toggle, and setting the var to 0 falls back to legacy per-frame
// cold-reset for debugging/benchmarking.
bool engine3dEnvFlagEnabled(const char* name, bool defaultWhenUnset = false) {
  const char* value = std::getenv(name);
  if (value == nullptr) {
    return defaultWhenUnset;
  }
  const std::string flag(value);
  return !(flag.empty() || flag == "0" || flag == "false" || flag == "FALSE");
}

void emitEngine3dTiming(
    std::ostream& diagnostics,
    bool enabled,
    const std::string& phase,
    double elapsedMs,
    std::size_t atomCount,
    const std::string& extra = "") {
  if (!enabled) {
    return;
  }
  std::ostringstream out;
  out << "[engine3d-timing] phase=" << phase
      << " ms=" << std::fixed << std::setprecision(3) << elapsedMs
      << " atoms=" << atomCount;
  if (!extra.empty()) {
    out << " " << extra;
  }
  diagnostics << out.str() << std::endl;
}

class AvogadroMechanics {
public:
  bool usesAvogadro() const {
    return true;
  }

  // When disabled, every optimize rebuilds the molecule + force field (pre-reuse behavior).
  // Used only by the benchmark toggle; the product leaves reuse on.
  void setForceFieldReuseEnabled(bool enabled) {
    m_reuseForceField = enabled;
  }

  void reset() {
    m_state = Avogadro::Calc::OptimizerState{};
    m_optimizerCold = true;
    // A new session means new topology; drop the cached molecule + force field so the next
    // optimize rebuilds them (see prepareForceField).
    m_uff.reset();
    m_molecule.reset();
    m_forceFieldReady = false;
    m_forceFieldAtomCount = 0;
    m_lastReport = notRunForceFieldReport();
  }

  void resetOptimizer() {
    m_state = Avogadro::Calc::OptimizerState{};
    m_optimizerCold = true;
  }

  // True from a reset until optimize next runs the optimizer. A step taken then carries no momentum
  // or history from earlier steps: it depends on the shape it starts from and the atoms it may move,
  // and on one thing the force field keeps between steps, UFF's van der Waals pair list. avogadrolibs
  // rebuilds that list (checking every tenth evaluation, once an atom has moved 2 A since the last
  // build) with every pair of atoms closer than 10 A, so two cold steps from the same shape can differ
  // only through a pair of atoms about 10 A or more apart.
  bool optimizerIsCold() const {
    return m_optimizerCold;
  }

  // Puts back the report of an earlier optimize as the last one, after a later optimize whose result
  // was thrown away (optimizeWithGeometryGuard's refused retry).
  void restoreLastReport(const ForceFieldReport& report) {
    m_lastReport = report;
  }

  const ForceFieldReport& lastReport() const {
    return m_lastReport;
  }

  ForceFieldReport optimize(
      const std::vector<std::string>& elements,
      const std::vector<Bond>& bonds,
      const std::vector<int>& formalCharges,
      std::vector<Coordinate>& coordinates,
      int frozenAtomIndex,
      std::size_t chunkIterations,
      const std::vector<bool>* mobileAtoms = nullptr) {
    if (coordinates.size() < 2) {
      m_lastReport = {
          true,
          false,
          "UFF",
          "skipped",
          std::numeric_limits<double>::quiet_NaN(),
          "UFF requires at least two atoms."};
      return m_lastReport;
    }

    // Build the molecule + UFF force field once per session and reuse it. Parameter derivation
    // (atom types, bonds/angles/torsions) depends only on topology, not geometry, so rebuilding
    // it on every drag/settle step was pure waste. Reuse the cached field and only refresh the
    // molecule coordinates, the position vector, and the mobile-atom mask each call.
    if (!m_forceFieldReady || !m_reuseForceField || m_forceFieldAtomCount != coordinates.size()) {
      if (!prepareForceField(elements, bonds, formalCharges, coordinates)) {
        return m_lastReport;
      }
    } else {
      refreshMoleculeCoordinates(coordinates);
    }

    Eigen::VectorXd positions(static_cast<Eigen::Index>(coordinates.size() * 3));
    for (std::size_t index = 0; index < coordinates.size(); ++index) {
      positions[static_cast<Eigen::Index>(index * 3)] = coordinates[index].x;
      positions[static_cast<Eigen::Index>(index * 3 + 1)] = coordinates[index].y;
      positions[static_cast<Eigen::Index>(index * 3 + 2)] = coordinates[index].z;
    }

    Eigen::VectorXd mask = Eigen::VectorXd::Ones(positions.size());
    if (mobileAtoms != nullptr && mobileAtoms->size() == coordinates.size()) {
      mask.setZero();
      for (std::size_t index = 0; index < coordinates.size(); ++index) {
        if ((*mobileAtoms)[index]) {
          mask[static_cast<Eigen::Index>(index * 3)] = 1.0;
          mask[static_cast<Eigen::Index>(index * 3 + 1)] = 1.0;
          mask[static_cast<Eigen::Index>(index * 3 + 2)] = 1.0;
        }
      }
    }
    if (frozenAtomIndex >= 0 && static_cast<std::size_t>(frozenAtomIndex) < coordinates.size()) {
      mask[static_cast<Eigen::Index>(frozenAtomIndex * 3)] = 0.0;
      mask[static_cast<Eigen::Index>(frozenAtomIndex * 3 + 1)] = 0.0;
      mask[static_cast<Eigen::Index>(frozenAtomIndex * 3 + 2)] = 0.0;
    }
    m_uff->setMask(mask);

    Avogadro::Calc::OptimizationOptions options;
    options.algorithm = Avogadro::Calc::OptimizationAlgorithm::Hybrid;
    options.chunkIterations = std::max<std::size_t>(1, chunkIterations);
    options.fire.maxMove = 0.18;
    options.lbfgs.maxStep = 0.18;

    const bool optimized = Avogadro::Calc::optimizeSteps(*m_uff, positions, options, &m_state);
    m_optimizerCold = false;
    if (!optimized || !positions.allFinite()) {
      m_lastReport = {
          true,
          false,
          "UFF",
          "failed",
          std::numeric_limits<double>::quiet_NaN(),
          "UFF optimization failed for the current molecule."};
      resetOptimizer();
      return m_lastReport;
    }

    for (std::size_t index = 0; index < coordinates.size(); ++index) {
      coordinates[index].x = positions[static_cast<Eigen::Index>(index * 3)];
      coordinates[index].y = positions[static_cast<Eigen::Index>(index * 3 + 1)];
      coordinates[index].z = positions[static_cast<Eigen::Index>(index * 3 + 2)];
    }

    double energy = m_state.energy;
    if (!std::isfinite(energy)) {
      energy = m_uff->evaluate(positions, nullptr);
    }
    if (std::isfinite(energy) && std::fabs(energy) > 1.0e6) {
      m_lastReport = {
          true,
          true,
          "UFF",
          "running",
          std::numeric_limits<double>::quiet_NaN(),
          "UFF energy exceeded the display range during constrained local relaxation."};
      return m_lastReport;
    }
    m_lastReport = {
        true,
        true,
        "UFF",
        std::isfinite(energy) ? "running" : "optimized",
        energy,
        ""};
    return m_lastReport;
  }

private:
  // Build the reusable molecule + UFF force field for the current topology. Returns false and
  // sets m_lastReport (leaving the cache empty) when an element is unsupported.
  bool prepareForceField(
      const std::vector<std::string>& elements,
      const std::vector<Bond>& bonds,
      const std::vector<int>& formalCharges,
      const std::vector<Coordinate>& coordinates) {
    m_uff.reset();
    m_molecule.reset();
    m_forceFieldReady = false;
    m_forceFieldAtomCount = 0;

    auto molecule = std::make_unique<Avogadro::Core::Molecule>();
    std::string unsupportedElement;
    for (std::size_t index = 0; index < coordinates.size(); ++index) {
      const std::string element = index < elements.size() ? elements[index] : "C";
      const unsigned char atomicNumber = Avogadro::Core::Elements::atomicNumberFromSymbol(element);
      if (atomicNumber == Avogadro::InvalidElement || atomicNumber == 0) {
        unsupportedElement = element;
        break;
      }
      molecule->addAtom(
          atomicNumber,
          Avogadro::Vector3(
              coordinates[index].x,
              coordinates[index].y,
              coordinates[index].z));
      if (index < formalCharges.size() && formalCharges[index] != 0) {
        const int charge = std::max(-8, std::min(8, formalCharges[index]));
        molecule->setFormalCharge(static_cast<Avogadro::Index>(index), static_cast<signed char>(charge));
      }
    }

    if (!unsupportedElement.empty()) {
      m_lastReport = {
          true,
          false,
          "UFF",
          "unsupported-element",
          std::numeric_limits<double>::quiet_NaN(),
          "UFF optimization skipped unsupported element: " + unsupportedElement};
      resetOptimizer();
      return false;
    }

    for (const Bond& bond : bonds) {
      if (bond.from < 0 || bond.to < 0 ||
          static_cast<std::size_t>(bond.from) >= coordinates.size() ||
          static_cast<std::size_t>(bond.to) >= coordinates.size()) {
        continue;
      }
      molecule->addBond(
          static_cast<Avogadro::Index>(bond.from),
          static_cast<Avogadro::Index>(bond.to),
          static_cast<unsigned char>(std::max(1, std::min(3, bond.order))));
    }

    auto uff = std::make_unique<Avogadro::Calc::UFF>();
    // setMolecule stores a raw pointer to the molecule; moving the unique_ptr afterwards keeps
    // the same heap object (and therefore that pointer) valid.
    uff->setMolecule(molecule.get());
    m_molecule = std::move(molecule);
    m_uff = std::move(uff);
    m_forceFieldAtomCount = coordinates.size();
    m_forceFieldReady = true;
    return true;
  }

  // Sync the cached molecule's atom positions to the current geometry. The optimizer works on
  // the position vector, but this keeps the molecule the UFF references consistent with it.
  void refreshMoleculeCoordinates(const std::vector<Coordinate>& coordinates) {
    if (!m_molecule) {
      return;
    }
    const std::size_t count = std::min(coordinates.size(), static_cast<std::size_t>(m_molecule->atomCount()));
    for (std::size_t index = 0; index < count; ++index) {
      m_molecule->setAtomPosition3d(
          static_cast<Avogadro::Index>(index),
          Avogadro::Vector3(
              coordinates[index].x,
              coordinates[index].y,
              coordinates[index].z));
    }
  }

  Avogadro::Calc::OptimizerState m_state;
  bool m_optimizerCold = true;
  std::unique_ptr<Avogadro::Core::Molecule> m_molecule;
  std::unique_ptr<Avogadro::Calc::UFF> m_uff;
  bool m_forceFieldReady = false;
  bool m_reuseForceField = true;
  std::size_t m_forceFieldAtomCount = 0;
  ForceFieldReport m_lastReport = notRunForceFieldReport();
};

// One optimizer step under the geometry guard. A refused step is undone and the optimizer reset, so
// the next step starts cold from the same shape.
// prePull, the shape before the current pull (null, the default, for none), gives a step that starts
// cold, and only such a step, two more chances before it is refused: the collapse check may accept its
// shrink as a recovery from the pull (collapseIsStretchRecovery), and, refused anyway, it is tried once
// more from the same shape with max(1, chunkIterations / 4) iterations (3 for a settle pass's 12, 1 for
// a drag frame's 3; with 1 iteration there is nothing shorter to retry). The retry must pass the same
// guard and must not fold the molecule against the pre-pull shape (foldsAgainstPrePullShape): a
// shorter step can pass the collapse check where the full one did not and still bring two atoms
// together, as it does in a deterministic pull of propyne's middle carbon, deepening the fold the
// earlier frames made. Neither chance touches a step the guard accepts, and with no prePull the step is
// judged exactly as before.
// A step refused with those chances spent sets *refusalRepeats: its next pass would start cold again,
// from the same shape, with the same atoms free, and be refused the same way (optimizeMobileAtoms).
// After a refused retry the mechanics' last report is put back to the first refused step's, the one it
// holds when there is no retry, so a caller that reads it (the annealed settle takes its energy as the
// baseline its trials must beat) sees the step the guard judged, not the retry's shorter one.
ForceFieldReport optimizeWithGeometryGuard(
    AvogadroMechanics& mechanics,
    const std::vector<std::string>& elements,
    const std::vector<Bond>& bonds,
    const std::vector<int>& formalCharges,
    std::vector<Coordinate>& coordinates,
    const std::vector<double>& restLengths,
    int frozenAtomIndex,
    std::size_t chunkIterations,
    const std::vector<bool>& mobileAtoms,
    const PrePullShape* prePull = nullptr,
    bool* refusalRepeats = nullptr) {
  const std::vector<Coordinate> before = coordinates;
  const PrePullShape* stepPrePull = mechanics.optimizerIsCold() ? prePull : nullptr;
  ForceFieldReport report = mechanics.optimize(
      elements,
      bonds,
      formalCharges,
      coordinates,
      frozenAtomIndex,
      chunkIterations,
      &mobileAtoms);
  if (!report.ok) {
    return report;
  }

  std::string reason;
  if (!geometryChangeIsUnsafe(before, coordinates, bonds, restLengths, mobileAtoms, reason, stepPrePull)) {
    return report;
  }
  coordinates = before;
  mechanics.resetOptimizer();

  if (stepPrePull != nullptr) {
    // One retry, cold, from the same shape: fewer iterations move each atom less (the optimizer caps
    // every iteration's move), so the retry cannot overshoot as far as the refused step did.
    if (chunkIterations > 1) {
      const std::size_t retryIterations = std::max<std::size_t>(1, chunkIterations / 4);
      const ForceFieldReport retry = mechanics.optimize(
          elements,
          bonds,
          formalCharges,
          coordinates,
          frozenAtomIndex,
          retryIterations,
          &mobileAtoms);
      std::string retryReason;
      if (retry.ok &&
          !geometryChangeIsUnsafe(before, coordinates, bonds, restLengths, mobileAtoms, retryReason, stepPrePull) &&
          !foldsAgainstPrePullShape(before, coordinates, *stepPrePull)) {
        return retry;
      }
      coordinates = before;
      mechanics.resetOptimizer();
      mechanics.restoreLastReport(report);
    }
    if (refusalRepeats != nullptr) {
      *refusalRepeats = true;
    }
  }

  report.status = "guarded";
  report.warning = reason;
  return report;
}

// Up to maxPasses guarded steps. It stops early when a step fails, or when a step is refused with its
// recovery chances spent (refusalRepeats). Every pass after that would start cold from the same shape,
// with the same atoms free and the same pre-pull shape, and repeat that step and its retry, so stopping
// leaves the coordinates (the shape the step started from), the optimizer (reset) and the refusal (its
// status and reason) as running them does. A repeated pass can differ from the first only through UFF's
// van der Waals pair list (AvogadroMechanics::optimizerIsCold), so only for a molecule with atoms about
// 10 A or more apart, and then in the energy reported with the refusal, which is the energy of the
// discarded step: in a refused settle of octa-2,4,6-triyne the eighth pass reports 2817.755949 kJ/mol
// where the first, and so stopping, reports 2817.755835. Such a pass could in principle also come out
// on the other side of a guard threshold; stopping removes that dependence on the pair list's timing.
// A step refused without a pre-pull shape (the annealed settle's, and any warm step) does not stop
// the loop, as before.
ForceFieldReport optimizeMobileAtoms(
    AvogadroMechanics& mechanics,
    const std::vector<std::string>& elements,
    const std::vector<Bond>& bonds,
    const std::vector<int>& formalCharges,
    std::vector<Coordinate>& coordinates,
    const std::vector<double>& restLengths,
    int frozenAtomIndex,
    const std::vector<bool>& mobileAtoms,
    std::size_t maxPasses,
    std::size_t chunkIterations,
    const PrePullShape* prePull = nullptr) {
  ForceFieldReport report = mechanics.lastReport();
  if (!mechanics.usesAvogadro() || !hasMobileAtoms(mobileAtoms)) {
    return report;
  }
  for (std::size_t pass = 0; pass < maxPasses; ++pass) {
    bool refusalRepeats = false;
    report = optimizeWithGeometryGuard(
        mechanics,
        elements,
        bonds,
        formalCharges,
        coordinates,
        restLengths,
        frozenAtomIndex,
        chunkIterations,
        mobileAtoms,
        prePull,
        &refusalRepeats);
    if (!report.ok || refusalRepeats) {
      break;
    }
  }
  return report;
}

// ---- Annealed settle v0 (env-gated, endDrag-only) ---------------------------
// A rotatable-bond rotor: an acyclic single bond whose smaller, fully-mobile side can be
// rotated about the bond axis to explore torsions during the endDrag settle. Rotation only
// moves `movers`; the two axis atoms stay put.
struct Rotor {
  int axisFrom;
  int axisTo;
  std::vector<int> movers;
};

// Atoms reachable from `start` over `bonds` without ever traversing the (bondA,bondB) edge.
// Used for ring detection (does the far axis atom come back?) and for side selection.
std::vector<int> reachableExcludingBond(
    std::size_t atomCount,
    const std::vector<Bond>& bonds,
    int start,
    int bondA,
    int bondB) {
  std::vector<int> result;
  if (start < 0 || static_cast<std::size_t>(start) >= atomCount) {
    return result;
  }
  std::vector<char> seen(atomCount, 0);
  std::vector<int> stack;
  seen[static_cast<std::size_t>(start)] = 1;
  stack.push_back(start);
  while (!stack.empty()) {
    const int current = stack.back();
    stack.pop_back();
    result.push_back(current);
    for (const Bond& bond : bonds) {
      if ((bond.from == bondA && bond.to == bondB) || (bond.from == bondB && bond.to == bondA)) {
        continue; // never cross the bond being cut
      }
      int next = -1;
      if (bond.from == current) {
        next = bond.to;
      } else if (bond.to == current) {
        next = bond.from;
      } else {
        continue;
      }
      if (next < 0 || static_cast<std::size_t>(next) >= atomCount || seen[static_cast<std::size_t>(next)]) {
        continue;
      }
      seen[static_cast<std::size_t>(next)] = 1;
      stack.push_back(next);
    }
  }
  return result;
}

// Enumerate local rotatable bonds: single, acyclic, non-terminal, whose smaller side is fully
// inside the mobile shell and no larger than `maxSideAtoms`.
std::vector<Rotor> rotatableBondsForMobileShell(
    std::size_t atomCount,
    const std::vector<Bond>& bonds,
    const std::vector<bool>& mobileAtoms,
    std::size_t maxSideAtoms) {
  std::vector<Rotor> rotors;
  for (const Bond& bond : bonds) {
    if (bond.order != 1) {
      continue; // single bonds only (skip double/triple/aromatic order)
    }
    const int a = bond.from;
    const int b = bond.to;
    if (a == b || a < 0 || b < 0 ||
        static_cast<std::size_t>(a) >= atomCount ||
        static_cast<std::size_t>(b) >= atomCount) {
      continue;
    }
    const std::vector<int> bSide = reachableExcludingBond(atomCount, bonds, b, a, b);
    std::vector<char> inBSide(atomCount, 0);
    bool inRing = false;
    for (const int idx : bSide) {
      if (idx == a) {
        inRing = true; // b reaches a without the bond => ring bond, not rotatable
        break;
      }
      inBSide[static_cast<std::size_t>(idx)] = 1;
    }
    if (inRing) {
      continue;
    }
    std::vector<int> bMovers; // b-side minus the axis atom b
    for (const int idx : bSide) {
      if (idx != b) {
        bMovers.push_back(idx);
      }
    }
    std::vector<int> aMovers; // complement minus the axis atom a
    for (std::size_t idx = 0; idx < atomCount; ++idx) {
      if (!inBSide[idx] && static_cast<int>(idx) != a) {
        aMovers.push_back(static_cast<int>(idx));
      }
    }
    // Rotate the smaller side: more local, cheaper, less disruptive.
    const std::vector<int>& movers = (bMovers.size() <= aMovers.size()) ? bMovers : aMovers;
    if (movers.empty() || movers.size() > maxSideAtoms) {
      continue; // terminal (e.g. X-H) or too large to be a local rotor
    }
    bool allMobile = true;
    for (const int idx : movers) {
      if (static_cast<std::size_t>(idx) >= mobileAtoms.size() || !mobileAtoms[static_cast<std::size_t>(idx)]) {
        allMobile = false;
        break;
      }
    }
    if (!allMobile) {
      continue; // rotation must perturb only mobile-shell atoms
    }
    rotors.push_back(Rotor{a, b, movers});
  }
  return rotors;
}

void rotatePointAboutAxis(
    Coordinate& point,
    const Coordinate& axisPoint,
    const Coordinate& axisDir, // normalized
    double angleRad) {
  const double vx = point.x - axisPoint.x;
  const double vy = point.y - axisPoint.y;
  const double vz = point.z - axisPoint.z;
  const double c = std::cos(angleRad);
  const double s = std::sin(angleRad);
  const double dot = vx * axisDir.x + vy * axisDir.y + vz * axisDir.z;
  // Rodrigues rotation: v*cos + (d x v)*sin + d*(d.v)*(1-cos)
  const double crossX = axisDir.y * vz - axisDir.z * vy;
  const double crossY = axisDir.z * vx - axisDir.x * vz;
  const double crossZ = axisDir.x * vy - axisDir.y * vx;
  point.x = axisPoint.x + vx * c + crossX * s + axisDir.x * dot * (1.0 - c);
  point.y = axisPoint.y + vy * c + crossY * s + axisDir.y * dot * (1.0 - c);
  point.z = axisPoint.z + vz * c + crossZ * s + axisDir.z * dot * (1.0 - c);
}

void rotateRotorSide(std::vector<Coordinate>& coordinates, const Rotor& rotor, double angleRad) {
  const std::size_t from = static_cast<std::size_t>(rotor.axisFrom);
  const std::size_t to = static_cast<std::size_t>(rotor.axisTo);
  if (from >= coordinates.size() || to >= coordinates.size()) {
    return;
  }
  Coordinate axisDir{
      coordinates[to].x - coordinates[from].x,
      coordinates[to].y - coordinates[from].y,
      coordinates[to].z - coordinates[from].z};
  const double length = std::sqrt(axisDir.x * axisDir.x + axisDir.y * axisDir.y + axisDir.z * axisDir.z);
  if (length < 1e-6) {
    return;
  }
  axisDir.x /= length;
  axisDir.y /= length;
  axisDir.z /= length;
  for (const int idx : rotor.movers) {
    if (idx < 0 || static_cast<std::size_t>(idx) >= coordinates.size()) {
      continue;
    }
    rotatePointAboutAxis(coordinates[static_cast<std::size_t>(idx)], coordinates[from], axisDir, angleRad);
  }
}

// Torsion-trial refinement layered on top of the deterministic settle: perturb each local
// rotor by a fixed set of angles, locally relax, and keep the lowest-energy candidate that
// passes the same geometry guard. Deterministic (no RNG); endDrag budget is bounded.
ForceFieldReport annealedSettle(
    AvogadroMechanics& mechanics,
    const std::vector<std::string>& elements,
    const std::vector<Bond>& bonds,
    const std::vector<int>& formalCharges,
    std::vector<Coordinate>& coordinates,
    const std::vector<double>& restLengths,
    const std::vector<Coordinate>& reference,
    int draggedAtomIndex,
    const std::vector<bool>& mobileAtoms,
    std::size_t& trialsRun) {
  ForceFieldReport bestReport = mechanics.lastReport();
  trialsRun = 0;
  if (!mechanics.usesAvogadro() || !hasMobileAtoms(mobileAtoms)) {
    return bestReport;
  }

  std::vector<Coordinate> best = coordinates;
  double bestEnergy = bestReport.energy;

  const std::size_t maxSideAtoms = 10;
  const std::vector<Rotor> rotors =
      rotatableBondsForMobileShell(coordinates.size(), bonds, mobileAtoms, maxSideAtoms);

  // Deterministic torsion offsets: +120, -120, +180 degrees.
  const double angles[] = {2.0943951023931953, -2.0943951023931953, 3.141592653589793};
  const std::size_t maxTrials = 12; // total budget across all rotors

  const Coordinate settledDragged =
      (draggedAtomIndex >= 0 && static_cast<std::size_t>(draggedAtomIndex) < best.size())
          ? best[static_cast<std::size_t>(draggedAtomIndex)]
          : Coordinate{0.0, 0.0, 0.0};

  for (const Rotor& rotor : rotors) {
    if (trialsRun >= maxTrials) {
      break;
    }
    for (const double angle : angles) {
      if (trialsRun >= maxTrials) {
        break;
      }
      std::vector<Coordinate> trial = best; // perturb from the current best
      rotateRotorSide(trial, rotor, angle);
      mechanics.resetOptimizer();
      ForceFieldReport report = optimizeMobileAtoms(
          mechanics, elements, bonds, formalCharges, trial, restLengths, -1, mobileAtoms, 4, 12);
      ++trialsRun;
      if (!report.ok || !allCoordinatesFinite(trial)) {
        continue;
      }
      std::string reason;
      if (geometryChangeIsUnsafe(reference, trial, bonds, restLengths, mobileAtoms, reason)) {
        continue;
      }
      // Reject candidates that fling the just-placed dragged atom away from the deterministic
      // settle position.
      if (draggedAtomIndex >= 0 &&
          coordinateDistance(trial[static_cast<std::size_t>(draggedAtomIndex)], settledDragged) > 0.75) {
        continue;
      }
      if (report.energy + 1e-3 < bestEnergy) {
        best = trial;
        bestEnergy = report.energy;
        bestReport = report;
      }
    }
  }

  coordinates = best;
  // Final polish on the winner, reverting if it wanders unsafe.
  mechanics.resetOptimizer();
  ForceFieldReport polished = optimizeMobileAtoms(
      mechanics, elements, bonds, formalCharges, coordinates, restLengths, -1, mobileAtoms, 6, 12);
  std::string polishReason;
  if (polished.ok && allCoordinatesFinite(coordinates) &&
      !geometryChangeIsUnsafe(reference, coordinates, bonds, restLengths, mobileAtoms, polishReason)) {
    bestReport = polished;
  } else {
    coordinates = best;
  }
  return bestReport;
}

// One Interactive 3D session. The stream handle() writes every line the moment it is emitted; the
// string handle() the module exports returns one request's whole output, and takeDiagnostics()
// hands over the timing text.
class Engine3dSession {
public:
  // Continuous constrained drag is the product default: preserving FIRE optimizer state across
  // updateDrag frames gives the buttery Avogadro-like elastic motion. CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG=0
  // restores the legacy per-frame cold-reset for debugging/benchmarking. Annealed settle stays
  // opt-in (default off) pending the visual release-jump acceptance.
  Engine3dSession()
      : activeSession("engine3d-session-1"),
        timingEnabled(engine3dEnvFlagEnabled("CHEMDRAFT_ENGINE3D_TIMING")),
        annealSettleEnabled(engine3dEnvFlagEnabled("CHEMDRAFT_ENGINE3D_ANNEAL_SETTLE")),
        continuousDragEnabled(engine3dEnvFlagEnabled("CHEMDRAFT_ENGINE3D_CONTINUOUS_DRAG", true)),
        forceField(mechanics.lastReport()) {
    mechanics.setForceFieldReuseEnabled(!engine3dEnvFlagEnabled("CHEMDRAFT_ENGINE3D_NO_REUSE"));
  }

  // Handles one request line, writing each output line to `out` (and each timing line to
  // `diagnostics`) as soon as it is emitted.
  void handle(const std::string& line, std::ostream& out, std::ostream& diagnostics) {
    const std::string id = requestId(line);
    const std::string type = jsonStringValue(line, "type");
    const std::string explicitSession = jsonStringValue(line, "sessionId");
    const std::string session = explicitSession.empty() ? activeSession : explicitSession;

    // Scoped requests must carry their own sessionId (matches the shared parseEngine3DMessageLine
    // contract). Without this, a stale or malformed updateDrag with no sessionId would silently
    // fall back to activeSession and mutate the live session instead of being rejected.
    if (type != "createSession" && explicitSession.empty()) {
      emitError(out, id, session, "Interactive 3D request is missing sessionId.");
      return;
    }

    if (type == "createSession") {
      const std::string molfile = jsonStringValue(line, "molfile");
      // V2000 only: parseMolfileGeometry reads V2000 fixed columns. Reject V3000 up front rather
      // than silently seeding default geometry (which would drop real connectivity/atom types).
      if (jsonStringValue(line, "format") == "molfile-v3000") {
        emitError(out, id, session, "Interactive 3D sidecar supports molfile-v2000 only; molfile-v3000 is not parsed.");
        return;
      }
      graphSignature = jsonStringValue(line, "graphSignature");
      bondSignature = jsonStringValue(line, "bondSignature");
      atomIds = jsonStringArrayValue(line, "atomIdByMolfileIndex");
      const MolfileGeometry geometry = parseMolfileGeometry(molfile, atomIds);
      const std::vector<Coordinate> initialCoordinates = coords3dByAtomIdValue(line, atomIds);
      coordinates = initialCoordinates.empty()
          ? (geometry.coordinates.empty() ? defaultCoordinatesForAtoms(atomIds) : geometry.coordinates)
          : initialCoordinates;
      elements = geometry.elements.empty() ? defaultElementsForAtoms(atomIds) : geometry.elements;
      bonds = geometry.bonds;
      formalCharges = geometry.formalCharges;
      if (coordinates.size() < atomIds.size()) {
        const std::vector<Coordinate> fallback = defaultCoordinatesForAtoms(atomIds);
        coordinates.insert(coordinates.end(), fallback.begin() + static_cast<long>(coordinates.size()), fallback.end());
      }
      if (elements.size() < atomIds.size()) {
        elements.resize(atomIds.size(), "C");
      }
      if (formalCharges.size() < atomIds.size()) {
        formalCharges.resize(atomIds.size(), 0);
      }
      addDeterministicDepthJitter(coordinates);
      restBondLengths = bondLengths(coordinates, bonds);
      dragReferenceCoordinates.clear();
      mechanics.reset();
      forceField = mechanics.lastReport();
      activeSession = session;
      emitOk(out, id, activeSession, "{\"sessionId\":\"" + activeSession + "\"}");
      emitReadyEvent(out, id, activeSession, atomIds, coordinates);
      emitCoordinatesChanged(out, id, activeSession, coordinateRevision, atomIds, coordinates, "embed");
      if (mechanics.usesAvogadro()) {
        const auto relaxStart = std::chrono::steady_clock::now();
        forceField = mechanics.optimize(elements, bonds, formalCharges, coordinates, -1, 18);
        emitEngine3dTiming(
            diagnostics,
            timingEnabled,
            "initial-relax",
            std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - relaxStart).count(),
            coordinates.size());
        if (!allCoordinatesFinite(coordinates)) {
          coordinates = initialCoordinates.empty()
              ? (geometry.coordinates.empty() ? defaultCoordinatesForAtoms(atomIds) : geometry.coordinates)
              : initialCoordinates;
          addDeterministicDepthJitter(coordinates);
          forceField = notRunForceFieldReport();
        } else {
          ++coordinateRevision;
          emitCoordinatesChanged(out, id, activeSession, coordinateRevision, atomIds, coordinates, "initial-relax");
        }
      }
      emitEnergyChanged(out, id, activeSession, forceField);
    } else if (type == "ping") {
      emitOk(out, id, session);
      emitEvent(out, id, session, "heartbeat");
    } else if (type == "beginDrag") {
      const std::string atomId = jsonStringValue(line, "atomId");
      const int draggedAtomIndex = atomIndexForId(atomIds, atomId);
      if (draggedAtomIndex < 0) {
        emitError(out, id, session, "Unknown dragged atom id.");
        return;
      }
      mechanics.resetOptimizer();
      dragReferenceCoordinates = coordinates;
      emitOk(out, id, session, "{\"draggedAtomId\":\"" + jsonEscape(atomId) + "\"}");
      out << "{\"protocolVersion\":" << kProtocolVersion
                << ",\"requestId\":\"" << id << ".event\",\"sessionId\":\"" << session
                << "\",\"type\":\"event\",\"eventType\":\"selectionChanged\","
                << "\"selectedAtomIds\":" << selectedAtomIdsJson(atomIds, draggedAtomIndex) << "}" << std::endl;
    } else if (type == "updateDrag") {
      const std::string atomId = jsonStringValue(line, "atomId");
      const int requestedDragIndex = atomIndexForId(atomIds, atomId);
      if (requestedDragIndex < 0) {
        emitError(out, id, session, "Unknown dragged atom id.");
        return;
      }
      const int draggedAtomIndex = requestedDragIndex;
      const Coordinate target = targetCoordinateFromRequest(
          line,
          coordinates[static_cast<std::size_t>(draggedAtomIndex)]);
      const std::vector<Coordinate> reference = dragReferenceCoordinates.size() == coordinates.size()
          ? dragReferenceCoordinates
          : coordinates;
      coordinates[static_cast<std::size_t>(draggedAtomIndex)] = target;
      clampDraggedAtomToBondReach(
          coordinates,
          bonds,
          restBondLengths,
          draggedAtomIndex,
          4,
          2.05,
          2.55);
      const Coordinate constrainedTarget = coordinates[static_cast<std::size_t>(draggedAtomIndex)];
      ++coordinateRevision;
      if (mechanics.usesAvogadro()) {
        // Continuous mode: preserve optimizer state (FIRE momentum) across updates so the
        // molecule flows viscously around the moving constraint instead of cold-restarting
        // each frame. Legacy mode cold-resets per update. Either way the geometry guard still
        // resets the optimizer when it reverts an unsafe step. The shape before the drag is the
        // pre-pull shape a recovery from the pull is measured against (optimizeWithGeometryGuard).
        if (!continuousDragEnabled) {
          mechanics.resetOptimizer();
        }
        const PrePullShape prePull(reference, elements, bonds);
        const std::vector<bool> mobileAtoms = localDragMobileAtoms(
            coordinates.size(),
            bonds,
            draggedAtomIndex,
            4,
            false);
        const auto dragStart = std::chrono::steady_clock::now();
        forceField = optimizeWithGeometryGuard(
            mechanics,
            elements,
            bonds,
            formalCharges,
            coordinates,
            restBondLengths,
            draggedAtomIndex,
            3,
            mobileAtoms,
            &prePull);
        emitEngine3dTiming(
            diagnostics,
            timingEnabled,
            "updateDrag",
            std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - dragStart).count(),
            coordinates.size());
        if (!forceField.ok || !allCoordinatesFinite(coordinates)) {
          coordinates = reference;
          coordinates[static_cast<std::size_t>(draggedAtomIndex)] = constrainedTarget;
        } else {
          removeOptimizerRigidBodyDrift(reference, coordinates, draggedAtomIndex, &constrainedTarget);
        }
      } else {
        applyProtocolScoutDrag(coordinates, bonds, draggedAtomIndex, constrainedTarget.x - reference[static_cast<std::size_t>(draggedAtomIndex)].x, constrainedTarget.y - reference[static_cast<std::size_t>(draggedAtomIndex)].y);
        coordinates[static_cast<std::size_t>(draggedAtomIndex)] = constrainedTarget;
        forceField = mechanics.lastReport();
      }
      emitOk(out, id, session);
      emitCoordinatesChanged(out, id, session, coordinateRevision, atomIds, coordinates, "drag");
      emitEnergyChanged(out, id, session, forceField);
    } else if (type == "endDrag") {
      const std::string atomId = jsonStringValue(line, "atomId");
      const int requestedDragIndex = atomIndexForId(atomIds, atomId);
      if (requestedDragIndex < 0) {
        emitError(out, id, session, "Unknown dragged atom id.");
        return;
      }
      const int draggedAtomIndex = requestedDragIndex;
      clampDraggedAtomToBondReach(
          coordinates,
          bonds,
          restBondLengths,
          draggedAtomIndex,
          4,
          2.05,
          2.55);
      const std::vector<Coordinate> reference = dragReferenceCoordinates.size() == coordinates.size()
          ? dragReferenceCoordinates
          : coordinates;
      if (mechanics.usesAvogadro()) {
        mechanics.resetOptimizer();
        const std::vector<bool> mobileAtoms = localDragMobileAtoms(
            coordinates.size(),
            bonds,
            draggedAtomIndex,
            5,
            true);
        const auto settleStart = std::chrono::steady_clock::now();
        // The settle relaxes the pulled shape back toward the shape before the drag, the pre-pull
        // shape its steps are measured against when they recover from the pull
        // (optimizeWithGeometryGuard). The annealed settle below passes none, so its trials are
        // judged, and its passes run, as before.
        const PrePullShape prePull(reference, elements, bonds);
        forceField = optimizeMobileAtoms(
            mechanics,
            elements,
            bonds,
            formalCharges,
            coordinates,
            restBondLengths,
            -1,
            mobileAtoms,
            8,
            12,
            &prePull);
        emitEngine3dTiming(
            diagnostics,
            timingEnabled,
            "endDrag-settle",
            std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - settleStart).count(),
            coordinates.size());
        if (!forceField.ok || !allCoordinatesFinite(coordinates)) {
          coordinates = reference;
        } else {
          clampDraggedAtomToBondReach(
              coordinates,
              bonds,
              restBondLengths,
              draggedAtomIndex,
              3,
              1.28,
              1.72);
          removeOptimizerRigidBodyDrift(reference, coordinates, draggedAtomIndex, nullptr);
        }
        // Env-gated torsion-trial refinement, layered on top of the deterministic settle.
        // endDrag-only; reuses the same mobile shell and geometry guard. Emits reason "settle"
        // unchanged (no protocol surface) — observability is the endDrag-anneal timing line.
        if (annealSettleEnabled && forceField.ok && allCoordinatesFinite(coordinates)) {
          std::size_t annealTrials = 0;
          const auto annealStart = std::chrono::steady_clock::now();
          const ForceFieldReport annealedReport = annealedSettle(
              mechanics,
              elements,
              bonds,
              formalCharges,
              coordinates,
              restBondLengths,
              reference,
              draggedAtomIndex,
              mobileAtoms,
              annealTrials);
          emitEngine3dTiming(
              diagnostics,
              timingEnabled,
              "endDrag-anneal",
              std::chrono::duration<double, std::milli>(std::chrono::steady_clock::now() - annealStart).count(),
              coordinates.size(),
              "trials=" + std::to_string(annealTrials));
          if (!allCoordinatesFinite(coordinates)) {
            coordinates = reference;
          } else {
            forceField = annealedReport;
            clampDraggedAtomToBondReach(
                coordinates,
                bonds,
                restBondLengths,
                draggedAtomIndex,
                3,
                1.28,
                1.72);
            removeOptimizerRigidBodyDrift(reference, coordinates, draggedAtomIndex, nullptr);
          }
        }
      }
      ++coordinateRevision;
      emitOk(out, id, session);
      emitCoordinatesChanged(out, id, session, coordinateRevision, atomIds, coordinates, "settle");
      emitEnergyChanged(out, id, session, forceField);
      dragReferenceCoordinates.clear();
    } else if (type == "commit") {
      emitCommit(out, id, session, coordinateRevision, graphSignature, bondSignature, atomIds, coordinates, forceField);
    } else if (type == "dispose") {
      emitOk(out, id, session);
      emitEvent(out, id, session, "closed");
      dragReferenceCoordinates.clear();
    } else {
      emitError(out, id, session, "Unknown interactive 3D request type.");
    }
  }

  // Handles one request line and returns the complete lines it printed, each ending in "\n"
  // (empty when it printed none). Timing lines collect for takeDiagnostics().
  std::string handle(const std::string& line) {
    std::ostringstream output;
    handle(line, output, diagnostics_);
    return output.str();
  }

  // Returns the timing text written since the last call and clears it.
  std::string takeDiagnostics() {
    std::string diagnostics = diagnostics_.str();
    diagnostics_.str(std::string());
    diagnostics_.clear();
    return diagnostics;
  }

private:
  std::string activeSession;
  std::string graphSignature;
  std::string bondSignature;
  unsigned int coordinateRevision = 0;
  std::vector<std::string> atomIds;
  std::vector<std::string> elements;
  std::vector<Coordinate> coordinates;
  std::vector<Bond> bonds;
  std::vector<int> formalCharges;
  std::vector<double> restBondLengths;
  AvogadroMechanics mechanics;
  const bool timingEnabled;
  const bool annealSettleEnabled;
  const bool continuousDragEnabled;
  ForceFieldReport forceField;
  std::vector<Coordinate> dragReferenceCoordinates;
  std::ostringstream diagnostics_;
};

// The module's identity, the same engine object a commit reports, plus the protocol version.
std::string buildInfo() {
  return std::string("{\"name\":\"") + kEngineName + "\",\"version\":\"" + kEngineVersion +
         "\",\"sourceCommit\":\"" + CHEMDRAFT_AVOGADRO3D_AVOGADRO_COMMIT +
         "\",\"protocolVersion\":" + std::to_string(kProtocolVersion) + "}";
}

}  // namespace

// The WebAssembly module's surface: one session per Engine3dSession, fed one request line at a time.
EMSCRIPTEN_BINDINGS(avogadro3d_module) {
  emscripten::class_<Engine3dSession>("Engine3dSession")
      .constructor<>()
      .function("handle", emscripten::select_overload<std::string(const std::string&)>(&Engine3dSession::handle))
      .function("takeDiagnostics", &Engine3dSession::takeDiagnostics);
  emscripten::function("buildInfo", &buildInfo);
}
