<?php
/* ============================================================
   cron.php — máy chủ tự chạy theo lịch, không ai bấm.

   Trên Hostinger: vào hPanel → Cron Jobs, đặt chạy mỗi 15 phút:
     php /home/uXXXXXX/public_html/api/cron.php

   Việc chính: đóng những ca bị bỏ quên. Nghe thì nhỏ, nhưng không có nó
   thì một người quên bấm "Ra ca" là HÔM SAU KHÔNG VÀO CA ĐƯỢC — cơ sở dữ
   liệu chỉ cho mỗi người một ca đang mở, và người đó không có cách nào tự
   gỡ ngoài việc đi tìm quản lý.
   ============================================================ */
declare(strict_types=1);

require __DIR__ . '/lib.php';

/* Chạy từ dòng lệnh thì không cần khoá. Nhưng nhiều gói hosting chỉ gọi
   cron được qua địa chỉ web — lúc đó phải có khoá, không thì ai biết địa
   chỉ cũng gọi được, và tệ hơn là gọi liên tục. */
$quaWeb = PHP_SAPI !== 'cli';
if ($quaWeb) {
  $khoa = shSetting('cron_key', '');
  if ($khoa === '') {
    $khoa = bin2hex(random_bytes(16));
    shSetSetting('cron_key', $khoa);
  }
  if (!hash_equals($khoa, (string)($_GET['key'] ?? ''))) {
    http_response_code(403);
    header('Content-Type: text/plain; charset=utf-8');
    echo "Thiếu hoặc sai khoá.\n";
    echo "Khoá nằm trong bảng settings, dòng cron_key.\n";
    exit;
  }
}

header('Content-Type: text/plain; charset=utf-8');
$now = time();
$ketQua = [];

/* ---------------- đóng ca bị bỏ quên ---------------- */

/* Mở quá SH_MAX_SHIFT_HOURS (mặc định 14 tiếng) thì chắc chắn là quên,
   không phải đang làm thật.

   Đóng vào đâu? KHÔNG đóng vào lúc này — người đó về từ tối qua, ghi giờ
   ra là 9 giờ sáng nay thì thành 19 tiếng công khống. Cũng không đoán bừa
   giờ về. Đóng đúng bằng giờ vào (thành 0 giờ công) rồi gắn cờ để quản lý
   nhìn thấy và sửa tay — thà thiếu rồi sửa, còn hơn tự tiện cộng thêm
   tiền cho người ta rồi không ai kiểm. */
$gioMax = defined('SH_MAX_SHIFT_HOURS') ? SH_MAX_SHIFT_HOURS : 14;
$moc    = $now - $gioMax * 3600;

$st = db()->prepare('SELECT a.id, a.employee_id, a.clock_in_at, e.name
                       FROM attendance a
                       JOIN employees e ON e.id = a.employee_id
                      WHERE a.clock_out_at IS NULL AND a.clock_in_at < ?');
$st->execute([$moc]);
$boQuen = $st->fetchAll();

foreach ($boQuen as $r) {
  db()->prepare('UPDATE attendance SET clock_out_at = clock_in_at, out_method = ?
                  WHERE id = ?')
      ->execute(['auto', (int)$r['id']]);
  shAddFlag((int)$r['id'], 'NO_CLOCK_OUT');
  shAudit(null, 'cron_close_shift',
          "{$r['name']} vào lúc " . date('d/m H:i', (int)$r['clock_in_at']) . ', quên chấm ra');
  $ketQua[] = "đóng ca bỏ quên: {$r['name']} (vào " . date('d/m H:i', (int)$r['clock_in_at']) . ')';
}

/* ---------------- dọn phiên đăng nhập quá cũ ---------------- */

/* Máy nào không dùng tới 90 ngày thì coi như bỏ. Giữ lại chỉ tổ để một
   cái điện thoại cũ bán đi rồi vẫn vào được app. */
$st = db()->prepare('DELETE FROM sessions WHERE last_seen < ?');
$st->execute([$now - 90 * 86400]);
if ($st->rowCount()) $ketQua[] = 'xoá ' . $st->rowCount() . ' phiên đăng nhập bỏ lâu';

/* ---------------- dọn nhật ký quá cũ ---------------- */

/* Giữ một năm là đủ để tra lại chuyện lương má; lâu hơn thì file cơ sở
   dữ liệu phình ra mà không ai đọc tới. */
$st = db()->prepare('DELETE FROM audit_log WHERE created_at < ?');
$st->execute([$now - 365 * 86400]);
if ($st->rowCount()) $ketQua[] = 'xoá ' . $st->rowCount() . ' dòng nhật ký cũ';

/* ---------------- sao lưu mỗi ngày ---------------- */

$sl = shSaoLuu();
if ($sl) $ketQua[] = 'sao lưu: ' . $sl;

/* ---------------- xong ---------------- */

shSetSetting('cron_last_run', (string)$now);

echo 'Chạy lúc ' . date('d/m/Y H:i', $now) . "\n";
echo $ketQua ? implode("\n", $ketQua) . "\n" : "Không có gì phải làm.\n";
