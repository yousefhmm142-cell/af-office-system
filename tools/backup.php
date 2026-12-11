<?php
/*
 * Used by start.bat before "migrate": saves a copy of the database, so a failed update
 * can be undone. Copies go to backend/storage/app/backups (ignored by git); the last 10 are kept.
 * Exit 0 = saved, or nothing to save (new database), or mysqldump not found (a warning is printed).
 * Exit 1 = mysqldump was found but the copy failed: start.bat stops before touching the tables.
 */
$env = __DIR__.'/../backend/.env';
$cfg = ['DB_HOST' => '127.0.0.1', 'DB_PORT' => '3306', 'DB_DATABASE' => 'af_office', 'DB_USERNAME' => 'root', 'DB_PASSWORD' => ''];
foreach (file_exists($env) ? file($env, FILE_IGNORE_NEW_LINES) : [] as $line) {
    if (preg_match('/^(DB_[A-Z]+)=(.*)$/', trim($line), $m) && array_key_exists($m[1], $cfg)) {
        $cfg[$m[1]] = trim($m[2], " \"'");
    }
}

// Nothing to save on a brand-new database.
try {
    $pdo = new PDO("mysql:host={$cfg['DB_HOST']};port={$cfg['DB_PORT']};dbname={$cfg['DB_DATABASE']}", $cfg['DB_USERNAME'], $cfg['DB_PASSWORD'], [PDO::ATTR_TIMEOUT => 5]);
    if (! $pdo->query("SHOW TABLES LIKE 'migrations'")->fetch()) {
        echo "    backup: new database, nothing to save\n";
        exit(0);
    }
} catch (Throwable $e) {
    echo "    backup: cannot open the database (".$e->getMessage().")\n";
    exit(1);
}

$dump = null;
$where = stripos(PHP_OS, 'WIN') === 0 ? 'where mysqldump 2>NUL' : 'command -v mysqldump 2>/dev/null';
$found = trim((string) shell_exec($where));
if ($found !== '') {
    $dump = strtok($found, "\r\n");
} else {
    foreach (['C:/laragon/bin/mysql/*/bin/mysqldump.exe', 'C:/laragon/bin/mariadb/*/bin/mysqldump.exe', 'C:/laragon/bin/mariadb/*/bin/mariadb-dump.exe'] as $pattern) {
        $hits = glob($pattern) ?: [];
        if ($hits) {
            rsort($hits);
            $dump = $hits[0];
            break;
        }
    }
}
if ($dump === null) {
    echo "    backup: WARNING mysqldump not found, no copy was saved\n";
    exit(0);
}

$dir = __DIR__.'/../backend/storage/app/backups';
if (! is_dir($dir)) {
    mkdir($dir, 0775, true);
}
$file = $dir.'/'.$cfg['DB_DATABASE'].'-'.date('Ymd-His').'.sql';
$cmd = escapeshellarg($dump).' --single-transaction --routines --default-character-set=utf8mb4'
    .' -h '.escapeshellarg($cfg['DB_HOST']).' -P '.escapeshellarg($cfg['DB_PORT'])
    .' -u '.escapeshellarg($cfg['DB_USERNAME'])
    .' --result-file='.escapeshellarg($file).' '.escapeshellarg($cfg['DB_DATABASE']);
// The password goes through the environment, never on the command line.
putenv('MYSQL_PWD='.$cfg['DB_PASSWORD']);
exec($cmd.' 2>&1', $out, $code);
putenv('MYSQL_PWD');
if ($code !== 0 || ! is_file($file) || filesize($file) === 0) {
    echo "    backup: FAILED\n".implode("\n", $out)."\n";
    @unlink($file);
    exit(1);
}
echo '    backup: saved '.realpath($file).' ('.round(filesize($file) / 1024).' KB)'."\n";

$all = glob($dir.'/'.$cfg['DB_DATABASE'].'-*.sql') ?: [];
sort($all);
foreach (array_slice($all, 0, max(0, count($all) - 10)) as $old) {
    @unlink($old);
}
exit(0);
