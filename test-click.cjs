const { execSync } = require('child_process');
try {
  execSync('cd clisus-app && npm run build 2>&1', { stdio: 'pipe' });
  console.log('Build successful');
} catch (e) {
  console.log('Build error:', e.message);
}
