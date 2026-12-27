// One path convention for both process entry points and stopped-writer backups.
// An empty path disables that component. Enabled files are required by default.
export const persistenceFiles = ({ jsonFile = '', roomStateFile = '', resultOutboxFile = '', spectatorOutboxFile = '' }) => ({
  platform: jsonFile,
  rooms: roomStateFile,
  duplicate: roomStateFile ? roomStateFile + '.duplicate' : '',
  results: resultOutboxFile,
  spectators: spectatorOutboxFile,
})
