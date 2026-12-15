export { default } from './middleware.js';

// Next reads the matcher statically from this production entry.
export const config = { matcher: ['/((?!_next/static|_next/image|favicon.ico).*)'] };
