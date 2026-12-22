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

/* Cùng một hàm với index.php (xem giải thích ở shDongCaQuen). */
foreach (shDongCaQuen() as $dong) $ketQua[] = $dong;

/* ---------------- dọn phiên cũ, nhật ký cũ ---------------- */

/* Cùng một hàm với index.php (chạy kèm lần sao lưu mỗi ngày). */
foreach (shDonDep() as $dong) $ketQua[] = $dong;

/* ---------------- sao lưu mỗi ngày ---------------- */

$sl = shSaoLuu();
if ($sl) $ketQua[] = 'sao lưu: ' . $sl;

/* ---------------- xong ---------------- */

shSetSetting('cron_last_run', (string)$now);

echo 'Chạy lúc ' . date('d/m/Y H:i', $now) . "\n";
echo $ketQua ? implode("\n", $ketQua) . "\n" : "Không có gì phải làm.\n";
