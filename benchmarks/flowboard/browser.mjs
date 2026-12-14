// Keep historical local run commands usable after the framework rename.
const executablePath = process.env.NUO_BROWSER || process.env.PAPER_BROWSER
export const browserChoice = executablePath ? { executablePath } : { channel: 'msedge' }
