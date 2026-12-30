// Split over several files so that they run at the same time.
import { checkFormat } from './check-format.mjs';

for (const format of ['wav', 'flac', 'aiff']) checkFormat(format);
