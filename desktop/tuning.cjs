const scale = 1_000_000;
const manifest = /(&lt;script id=&quot;gameforge-tuning&quot; type=&quot;application\/octet-stream&quot;&gt;)([A-Za-z0-9+/=]{1,16384})(&lt;\/script&gt;)/;

function validNumber(value, maximum = 1_000_000_000) {
  return Number.isFinite(value) && Math.abs(value) <= maximum &&
    Math.round(value * scale) / scale === value;
}

function onStep(value, parameter) {
  return validNumber(value) && value >= parameter.min && value <= parameter.max &&
    (Math.round(value * scale) - Math.round(parameter.min * scale)) % Math.round(parameter.step * scale) === 0;
}

function readTuning(html) {
  const encoded = html.match(manifest)?.[2];
  if (!encoded) return [];
  try {
    return validatedTuning(JSON.parse(Buffer.from(encoded, 'base64').toString('utf8')));
  } catch {
    return [];
  }
}

function validatedTuning(parameters) {
  if (!Array.isArray(parameters) || parameters.length > 8) return [];
  const ids = new Set();
  for (const parameter of parameters) {
    if (!parameter || typeof parameter.id !== 'string' || !/^[A-Za-z][A-Za-z0-9_]{0,39}$/.test(parameter.id) ||
        ids.has(parameter.id) || typeof parameter.label !== 'string' || !parameter.label.trim() ||
        parameter.label.length > 40 || (parameter.unit !== undefined &&
          (typeof parameter.unit !== 'string' || parameter.unit.length > 12)) ||
        !validNumber(parameter.min) || !validNumber(parameter.max) || parameter.min >= parameter.max ||
        !validNumber(parameter.step, 2_000_000_000) || parameter.step <= 0 ||
        !onStep(parameter.max, parameter) || !onStep(parameter.default, parameter) ||
        !['live', 'nextRound'].includes(parameter.apply)) return [];
    ids.add(parameter.id);
  }
  return parameters;
}

function tuningValues(parameters, input) {
  if (!input || typeof input !== 'object' || Array.isArray(input) || Object.keys(input).length !== parameters.length ||
      !parameters.every((parameter) => Object.hasOwn(input, parameter.id) && onStep(input[parameter.id], parameter))) {
    return null;
  }
  return Object.fromEntries(parameters.map((parameter) => [parameter.id, input[parameter.id]]));
}

function tunedHtml(html, parameters, values) {
  const updated = parameters.map((parameter) => ({ ...parameter, default: values[parameter.id] }));
  const data = Buffer.from(JSON.stringify(updated), 'utf8').toString('base64');
  return html.replace(manifest, (_match, open, _old, close) => open + data + close);
}

module.exports = { readTuning, validatedTuning, tuningValues, tunedHtml };
