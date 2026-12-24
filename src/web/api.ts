import { createHttpTransport, tokenFromAddress } from './transport/http.js';
import { createTauriTransport } from './transport/tauri.js';

export { ApiError } from './transport/index.js';

// Vite replaces the mode with a constant, so a build holds only one transport.
export const api =
  import.meta.env.MODE === 'http' ? createHttpTransport(tokenFromAddress()) : createTauriTransport();
