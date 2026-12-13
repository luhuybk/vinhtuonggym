<?php
/* ============================================================
   xuat.php — cổng tải bản sao dữ liệu, để sao lưu RA NGOÀI máy chủ.

   Máy của chủ gọi mỗi ngày, kéo về:
     · một bản chụp nhất quán của cơ sở dữ liệu,
     · các tệp nằm cạnh nó (ảnh chấm công, tệp tải lên) và config.php.

   Bảo vệ: chỉ nhận POST kèm khoá ở header X-Backup-Key. Khoá là 64 ký tự
   ngẫu nhiên, CHỈ nằm trên máy của chủ; ở đây chỉ có SHA-256 của nó, nên
   đọc được mã nguồn cũng không suy ra khoá. Thiếu hoặc sai khoá → 404, y
   như không có trang này. Đổi khoá = đổi XUAT_HASH rồi đưa lên lại.

   Cổng này CHỈ ĐỌC dữ liệu. Thứ duy nhất nó ghi là một file tạm (bản chụp
   CSDL) cạnh file dữ liệu, gửi xong thì xoá.

   Lệnh (ô POST `what`):
     info              → JSON: cỡ CSDL + danh sách tệp kèm theo
     db                → bản chụp CSDL nén gzip (X-Size, X-Sha256 = của bản chưa nén)
     file, name=<tên>  → một tệp có trong danh sách của `info`
   ============================================================ */
declare(strict_types=1);

const XUAT_HASH = '87c0cca324f069e9c95e9b169d0c5918729b53e8b94041a087618eb9f8f25c1f';
/* Thư mục con (cạnh file dữ liệu) được phép tải. Không quét cả thư mục dữ
   liệu: nếu ai đó trỏ DB_FILE ra thư mục nhà thì sẽ thành tải cả máy chủ. */
const XUAT_DIRS = ['photos', 'uploads'];

header('Cache-Control: no-store');
header('X-Robots-Tag: noindex, nofollow');

$khoa = (string)($_SERVER['HTTP_X_BACKUP_KEY'] ?? '');
if (($_SERVER['REQUEST_METHOD'] ?? '') !== 'POST' || strlen($khoa) !== 64
    || !hash_equals(XUAT_HASH, hash('sha256', $khoa))) {
  usleep(250000);
  http_response_code(404);
  exit;
}

require __DIR__ . '/lib.php';

@ini_set('zlib.output_compression', '0');
@set_time_limit(900);

function xuatLoi(string $msg, int $code = 500) {
  http_response_code($code);
  header('Content-Type: text/plain; charset=utf-8');
  echo $msg;
  exit;
}

/* Danh sách tệp kèm theo: tên → đường dẫn thật. Tên do máy chủ tự liệt kê,
   lệnh `file` chỉ nhận đúng một tên trong danh sách này. */
function xuatTep(): array {
  global $DB_FILE;
  $ra = [];
  foreach (get_included_files() as $f)
    if (basename($f) === 'config.php') { $ra['config.php'] = $f; break; }
  $goc = dirname((string)$DB_FILE);
  foreach (XUAT_DIRS as $sub) {
    $d = $goc . '/' . $sub;
    if (!is_dir($d)) continue;
    $it = new RecursiveIteratorIterator(new RecursiveDirectoryIterator($d, FilesystemIterator::SKIP_DOTS));
    foreach ($it as $f) {
      if (!$f->isFile() || $f->isLink()) continue;
      $ten = $f->getFilename();
      if ($ten === '' || $ten[0] === '.' || preg_match('/\.(sqlite|db|tmp)\b/i', $ten)) continue;
      $ra[$sub . '/' . ltrim(str_replace('\\', '/', substr($f->getPathname(), strlen($d))), '/')] = $f->getPathname();
      if (count($ra) >= 50000) break 2;
    }
  }
  return $ra;
}

function xuatGui(string $duong, string $kieu) {
  while (ob_get_level()) ob_end_clean();
  header('Content-Type: ' . $kieu);
  header('Content-Length: ' . filesize($duong));
  header('X-Sha256: ' . hash_file('sha256', $duong));
  readfile($duong);
  exit;
}

$what = (string)($_POST['what'] ?? 'info');

if ($what === 'info') {
  $tep = [];
  foreach (xuatTep() as $ten => $duong)
    $tep[] = ['name' => $ten, 'size' => (int)@filesize($duong), 'mtime' => (int)@filemtime($duong)];
  header('Content-Type: application/json; charset=utf-8');
  echo json_encode(['ok' => true, 'db_size' => (int)@filesize((string)$DB_FILE), 'db_name' => basename((string)$DB_FILE),
                    'sqlite' => (string)db()->query('select sqlite_version()')->fetchColumn(),
                    'time' => time(), 'files' => $tep], JSON_UNESCAPED_UNICODE);
  exit;
}

if ($what === 'file') {
  $ten = (string)($_POST['name'] ?? '');
  $ds = xuatTep();
  if (!isset($ds[$ten]) || !is_file($ds[$ten])) xuatLoi('Không có tệp này.', 404);
  xuatGui($ds[$ten], 'application/octet-stream');
}

if ($what === 'db') {
  $dir = dirname((string)$DB_FILE);
  foreach (glob($dir . '/.xuat-*.sqlite.tmp') ?: [] as $cu)        // bản tạm sót lại từ lần bị ngắt giữa chừng
    if ((int)@filemtime($cu) < time() - 3600) @unlink($cu);
  $tam = $dir . '/.xuat-' . bin2hex(random_bytes(8)) . '.sqlite.tmp';
  register_shutdown_function(function () use ($tam) { @unlink($tam); });
  try {
    db()->exec('VACUUM INTO ' . db()->quote($tam));                // bản chụp nhất quán, không chặn người đang dùng
  } catch (Throwable $e) {
    xuatLoi('Không chụp được cơ sở dữ liệu: ' . $e->getMessage());
  }
  if (!is_file($tam) || filesize($tam) < 512) xuatLoi('Bản chụp cơ sở dữ liệu rỗng.');
  while (ob_get_level()) ob_end_clean();
  header('Content-Type: application/gzip');
  header('X-Size: ' . filesize($tam));
  header('X-Sha256: ' . hash_file('sha256', $tam));
  $nen = deflate_init(ZLIB_ENCODING_GZIP, ['level' => 6]);
  $vao = fopen($tam, 'rb');
  while (!feof($vao)) { echo deflate_add($nen, (string)fread($vao, 1 << 20), ZLIB_NO_FLUSH); flush(); }
  fclose($vao);
  echo deflate_add($nen, '', ZLIB_FINISH);
  exit;
}

xuatLoi('Lệnh không hợp lệ.', 400);
