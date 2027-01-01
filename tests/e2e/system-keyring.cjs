// Playwright makes Chromium ignore the keyring of a Linux desktop. Docly needs it to encrypt saved signatures, as it does for users.
require('electron').app.commandLine.removeSwitch('password-store');
