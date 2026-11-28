/* Tạo mã PIN để dán vào api/config.php.

   Chạy:  node tools/hash-pin.js
          node tools/hash-pin.js 482913

   PIN thật không đi đâu cả — không gửi lên mạng, không ghi ra file.
   Thứ in ra là mã băm PBKDF2-SHA256, từ đó không suy ngược lại được.
   PHP kiểm bằng hash_pbkdf2() với đúng tham số này (xem shVerifyPin
   trong api/lib.php).                                                  */
const crypto   = require('crypto');
const readline = require('readline');

const ITER = 210000;                       // đủ chậm để dò PIN không bõ công
const LEN  = 32;

function make(pin){
  const salt = crypto.randomBytes(16);
  const hash = crypto.pbkdf2Sync(pin, salt, ITER, LEN, 'sha256');
  return `pbkdf2_sha256$${ITER}$${salt.toString('base64')}$${hash.toString('base64')}`;
}

/* PIN 6 số chỉ có một triệu tổ hợp. Máy chủ đã chặn gõ sai 5 lần là khoá
   5 phút, nhưng vẫn nên tránh mấy dãy ai cũng thử đầu tiên. */
const TAM  = ['123456','000000','111111','654321','123123','121212','112233'];

function report(pin){
  if (!/^\d{6}$/.test(pin)){
    console.error('\n⚠︎  PIN phải đúng 6 chữ số.\n');
    process.exit(1);
  }
  if (TAM.includes(pin)){
    console.error('\n⚠︎  "' + pin + '" nằm trong danh sách người ta đoán đầu tiên.');
    console.error('    Đây là tài khoản chủ — sửa được giờ công của cả quán.');
    console.error('    Chọn số khác đi.\n');
    process.exit(1);
  }
  if (/^(\d)\1{5}$/.test(pin) || '0123456789'.includes(pin) || '9876543210'.includes(pin)){
    console.error('\n⚠︎  PIN toàn số giống nhau hoặc chạy liền dãy thì dễ đoán quá.\n');
    process.exit(1);
  }

  console.log('\nDán nguyên dòng dưới đây vào api/config.php:\n');
  console.log(`define('SH_OWNER_PIN', '${make(pin)}');\n`);
  console.log('Nhớ sửa cả SH_OWNER_PHONE thành số điện thoại bạn dùng để đăng nhập.');
  console.log('Đổi PIN về sau: chạy lại lệnh này và thay dòng đó.\n');
}

const arg = process.argv.slice(2).join('').trim();
if (arg){ report(arg); }
else {
  const rl = readline.createInterface({input: process.stdin, output: process.stdout});
  rl.question('PIN 6 số bạn muốn dùng: ', a => {
    rl.close();
    const pin = a.trim();
    if (!pin){ console.error('Chưa nhập gì cả.'); process.exit(1); }
    report(pin);
  });
}
