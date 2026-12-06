const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');

const websiteRoot = path.join(__dirname, '..');
const html = fs.readFileSync(path.join(websiteRoot, 'index.html'), 'utf8');
const css = fs.readFileSync(path.join(websiteRoot, 'styles.css'), 'utf8');
const pagesWorkflow = fs.readFileSync(path.join(websiteRoot, '..', '.github', 'workflows', 'admin-staging-web.yml'), 'utf8');

test('page keeps the approved production APK URL and release details', () => {
  assert.match(html, /Download PaisaPay App/);
  assert.match(html, /paisapay-user-production-1\.1\.41-52-20261205T224012Z\.apk/);
  assert.match(html, /1\.1\.41/);
  assert.match(html, /About 103 MB/);
  assert.match(html, /ADB14ACAFBC55F4E43D3817290540AD482CDC6678839863999878FC5977AE621/);
  assert.equal((html.match(/href="https:\/\/github\.com\/dummanihemanth86-cyber\/cd-C-paisapay_starter\/releases\/download\/paisapay-user-v1\.1\.41\//g) || []).length, 2);
});

test('page remains download-only with no registration, login, OTP, API, or session flow', () => {
  assert.doesNotMatch(html, /register|sign in|login|OTP|paisapay-api-base/i);
  assert.doesNotMatch(html, /<form\b|<script\b/i);
  assert.doesNotMatch(html, /localStorage|sessionStorage|fetch\s*\(/i);
  assert.equal(fs.existsSync(path.join(websiteRoot, 'app.js')), false);
  assert.equal(fs.existsSync(path.join(websiteRoot, 'api.js')), false);
});

test('page uses the minimal premium palette and keeps unconfirmed commission offers hidden', () => {
  assert.match(html, /Welcome to<br><span>PaisaPay/);
  assert.match(html, /Your Digital Financial Experience/);
  assert.equal((html.match(/class="feature-card"/g) || []).length, 4);
  assert.doesNotMatch(html, /7\s*%\s*Commission|Invite Friends & Grow Together/i);
  assert.match(css, /--ink:\s*#111111/);
  assert.match(css, /--gold:\s*#d4a52c/i);
  assert.match(css, /--gold-soft:\s*#f7e8bc/i);
  assert.match(css, /--surface:\s*#fafaf8/i);
  assert.match(css, /--line:\s*#ececec/i);
  assert.doesNotMatch(css, /@import|fonts\.googleapis\.com/);
});

test('mobile layout has touch-sized CTAs, sticky download access, and reduced-motion support', () => {
  assert.match(html, /name="viewport" content="width=device-width, initial-scale=1"/);
  assert.match(html, /class="mobile-download-cta" href="https:\/\/github\.com\//);
  assert.match(html, /Back to top/);
  assert.match(css, /@media\s*\(max-width:\s*600px\)/);
  assert.match(css, /@media\s*\(max-width:\s*360px\)/);
  assert.match(css, /\.download-button\s*\{[^}]*min-height:\s*70px/s);
  assert.match(css, /\.mobile-download-cta\s*\{[^}]*display:\s*none/s);
  assert.match(css, /@media\s*\(max-width:\s*600px\)[\s\S]*?\.mobile-download-cta\s*\{[^}]*position:\s*fixed/s);
  assert.match(css, /prefers-reduced-motion:\s*reduce/);
});

test('navigation, micro-interactions, and brand assets are present without third-party scripts', () => {
  assert.match(html, /aria-label="Main navigation"/);
  assert.match(html, /aria-label="Mobile navigation"/);
  assert.match(html, /id="download"/);
  assert.match(html, /id="install"/);
  assert.match(css, /position:\s*sticky/);
  assert.match(css, /@keyframes button-shine/);
  assert.match(css, /:focus-visible/);
  assert.equal(fs.existsSync(path.join(websiteRoot, 'assets', 'paisapay-crowned-rupee-mark.png')), true);
});

test('Pages workflow publishes the download-only website and required relative assets under /download', () => {
  assert.match(pagesWorkflow, /cp website\/index\.html website\/styles\.css apps\/admin-app\/dist\/download\//);
  assert.match(pagesWorkflow, /cp -R website\/assets apps\/admin-app\/dist\/download\/assets/);
  assert.match(pagesWorkflow, /node --test website\/tests\/downloadPage\.test\.cjs/);
  assert.doesNotMatch(pagesWorkflow, /cp download-site\/index\.html/);
  assert.match(pagesWorkflow, /node --test apps\/admin-app\/apiEnvironment\.test\.cjs/);
  assert.match(pagesWorkflow, /EXPO_PUBLIC_ADMIN_DEPLOYMENT_ENV, isDev: false/);
  assert.match(pagesWorkflow, /paisapay-api-staging\.onrender\.com' apps\/admin-app\/dist/);
  assert.match(html, /href="\.\/styles\.css"/);
  assert.match(html, /src="\.\/assets\/paisapay-crowned-rupee-mark\.png"/);
});
