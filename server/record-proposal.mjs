// Shared by the project tool, paired reader and board. A proposal carries
// no authority to write and cannot choose its project, track or session.
const text = (s, n) => typeof s === 'string' && s.length <= n && !!s.trim() &&
  !/[\x00-\x08\x0b\x0c\x0e-\x1f\x7f]/.test(s);
const line = (s, n) => text(s, n) && s === s.trim() && !/[\r\n\t\u0085\u2028\u2029\p{Bidi_Control}]/u.test(s);
function filePattern(value) {
  if (!line(value, 240)) return false;
  const path = value.replace(/^\((?:edit|read|search)(?:[ ,]+(?:edit|read|search))*\)\s*/i, '')
    .replaceAll('\\', '/').replace(/^(\.\/)+/, '');
  return !!path && !/^(?:[a-z]:|\/|\()/i.test(path) && !path.split('/').includes('..');
}

export function recordProposal(input) {
  if (!input || typeof input !== 'object' || Array.isArray(input)) return;
  const { kind, requestId, title, words, body, files } = input;
  if (typeof requestId !== 'string' || !/^[a-zA-Z0-9_-]{1,80}$/.test(requestId) ||
      !['decision', 'fact', 'note'].includes(kind)) return;
  const record = { requestId, kind };
  if (kind !== 'note') {
    if (!line(title, 160)) return;
    record.title = title;
    if (files !== undefined) {
      if (!Array.isArray(files) || files.length > 12 || ![...files].every(filePattern)) return;
      record.files = [...files];
    }
  }
  if (kind === 'decision') {
    if (!text(words, 4000)) return;
    record.words = words;
  }
  if (kind !== 'decision' || body !== undefined) {
    if (!text(body, 4000)) return;
    record.body = body;
  }
  if (Object.keys(input).every(key => Object.hasOwn(record, key)) &&
      Object.keys(record).every(key => Object.hasOwn(input, key))) return record;
}
