// Size the body, Chromium's retained resource and the outer CDP message in
// their own representations. Text storage, base64 and JSON escaping take space.
export const MAX_JSON_BYTES = 32 * 1024 * 1024
export const RESOURCE_BUFFER_BYTES = 2 * MAX_JSON_BYTES
export const MAX_CDP_FRAME_BYTES = 4 * MAX_JSON_BYTES
