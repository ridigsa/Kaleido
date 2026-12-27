// Posters are stored as uploaded, so the file must really be the image type
// it claims to be. The first bytes of a file say what it is; a renamed PDF
// or script is refused before it reaches the database.

export const POSTER_MAX_BYTES = 1024 * 1024; // 1 MB

export const POSTER_TYPES = Object.freeze(['image/jpeg', 'image/png', 'image/webp']);

const startsWith = (bytes, signature, offset = 0) =>
  bytes.length >= offset + signature.length && signature.every((byte, i) => bytes[offset + i] === byte);

const ascii = (text) => [...text].map((ch) => ch.charCodeAt(0));

/** The image type the bytes actually hold, or null if they are none of the accepted ones. */
export function detectPosterType(bytes) {
  if (startsWith(bytes, [0xff, 0xd8, 0xff])) return 'image/jpeg';
  if (startsWith(bytes, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'image/png';
  if (startsWith(bytes, ascii('RIFF')) && startsWith(bytes, ascii('WEBP'), 8)) return 'image/webp';
  return null;
}
