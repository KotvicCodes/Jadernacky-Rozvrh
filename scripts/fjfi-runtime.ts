// Bundled for Node by preprocess-fjfi.mjs; shares the app's recognition logic.
export { recognizeOfficial } from '../src/import/recognize';
export { createOcrReader } from '../src/import/ocr-reader';
export { detectGeometry, isBlankGrid } from '../src/import/fjfi';
export { parseOfficialTimetable, parseRoomTimetable, parseRoomTimetables } from '../src/import/official-data';
export { reconcileSharedLessons } from '../src/import/reconcile';
