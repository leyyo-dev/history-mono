import { packageGuard } from '@leyyo/core';

// Imported first by index.ts: a second copy of the package fails here, before it is used. With the
// module URL, so the texts of its literals are found (txt.1.7).
packageGuard.register('@leyyo/history-reader', import.meta.url);
