<?php
// The browser and Vite proxy must reach the two processes started by this launcher.
if (($argv[1] ?? '') === 'check') {
    foreach ([8000, 5173] as $port) {
        $socket = @stream_socket_client("tcp://127.0.0.1:$port", $errno, $error, 1);
        if ($socket) {
            fclose($socket);
            fwrite(STDERR, "Port $port is already in use. Close the old AF Office server and interface windows before running start.bat again.\n");
            exit(1);
        }
    }
    exit(0);
}

$context = stream_context_create(['http' => ['timeout' => 2, 'follow_location' => 0]]);
$deadline = time() + 60;
do {
    if (@file_get_contents('http://127.0.0.1:8000/up', false, $context) !== false
        && @file_get_contents('http://127.0.0.1:5173/@vite/client', false, $context) !== false) {
        exit(0);
    }
    usleep(500000);
} while (time() < $deadline);
fwrite(STDERR, "Startup timed out. Check the AF Office server and interface windows for errors.\n");
exit(1);
