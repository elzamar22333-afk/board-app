const fs = require('fs');
const path = require('path');

const desktopDir = __dirname;
const projectRoot = path.resolve(desktopDir, '..');
const resourcesDir = path.join(desktopDir, 'build-resources');

function copyTree(source, destination) {
  if (!fs.existsSync(source)) throw new Error(`Required build input is missing: ${source}`);
  fs.rmSync(destination, { recursive: true, force: true });
  fs.cpSync(source, destination, { recursive: true });
}

copyTree(path.join(projectRoot, 'server'), path.join(resourcesDir, 'server'));
copyTree(path.join(projectRoot, 'mobile_app', 'www'), path.join(resourcesDir, 'mobile_app', 'www'));
console.log('Desktop build resources staged successfully.');
