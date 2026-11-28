/* Đóng gói app để đưa lên máy chủ (Hostinger…).
   Chạy:  node build.js

   Tạo ra thư mục dist/ — đem upload thẳng vào public_html.

   Chỉ những tệp cần cho người dùng mới vào dist/. Mã nguồn phụ trợ
   (build.js, README, tools/) ở lại trên máy: đưa lên máy chủ là ai cũng
   tải về đọc được.

   api/config.php cũng KHÔNG vào dist/ — mã PIN của bạn nằm trong đó, và
   trên máy chủ nó đã có sẵn rồi, ghi đè lên là mất.                    */
const fs     = require('fs');
const path   = require('path');
const crypto = require('crypto');

const dir  = __dirname;
const DIST = path.join(dir, 'dist');
const read = p => fs.readFileSync(path.join(dir, p), 'utf8');

const JS = ['js/api.js', 'js/anh.js', 'js/views.js', 'js/app.js', 'js/gym.js'];

/* ---------- mã phiên bản: đổi khi và chỉ khi mã nguồn đổi ---------- */
const srcFiles = ['index.html', 'css/style.css', ...JS];
const VERSION = crypto.createHash('sha1')
  .update(srcFiles.map(read).join('\0')).digest('hex').slice(0, 8);

/* ---------- kiểm cú pháp trước khi đóng gói ----------
   Thà dừng ở đây còn hơn để một dấu ngoặc thiếu biến thành trang trắng
   trên điện thoại nhân viên, lúc đó không có cách nào biết hỏng ở đâu. */
try {
  new Function(JS.map(f => read(f)).join('\n;\n'));
} catch (e) {
  console.error('\n✗ Mã JavaScript có lỗi cú pháp — chưa dựng gì cả:\n  ' + e.message + '\n');
  process.exit(1);
}

/* ---------- dựng dist/ ---------- */
fs.rmSync(DIST, {recursive: true, force: true});

const put = (rel, data) => {
  const f = path.join(DIST, rel);
  fs.mkdirSync(path.dirname(f), {recursive: true});
  fs.writeFileSync(f, data);
};
const copy = rel => put(rel, fs.readFileSync(path.join(dir, rel)));

/* Gắn ?v= vào css/js để trình duyệt không dùng bản cũ sau khi cập nhật —
   nhân viên không ai biết bấm Ctrl+F5, và bảo họ làm vậy cũng vô ích. */
put('index.html', read('index.html').replace(
  /(href|src)="((?:css|js)\/[^"]+)"/g, (_, a, p) => `${a}="${p}?v=${VERSION}"`));

for (const f of ['css/style.css', ...JS, 'manifest.webmanifest', 'icon.svg']) copy(f);

/* Phần máy chủ: mọi thứ trừ config.php và dữ liệu. */
for (const f of ['index.php', 'lib.php', 'gym.php', 'schema.sql', '.htaccess']) copy('api/' + f);
if (fs.existsSync(path.join(dir, 'api/cron.php'))) copy('api/cron.php');
copy('api/config.example.php');

console.log(`\n✓ Đã dựng dist/ (bản ${VERSION})\n`);
console.log('Upload toàn bộ dist/ vào public_html trên Hostinger.');
console.log('Lần đầu, nhớ tạo api/config.php trên máy chủ:');
console.log('  1. chạy "node tools/hash-pin.js" ở máy để tạo mã PIN');
console.log('  2. chép api/config.example.php thành api/config.php');
console.log('  3. dán mã PIN và số điện thoại của bạn vào\n');
console.log('Những lần sau chỉ cần upload đè — config.php và dữ liệu không bị đụng.\n');
