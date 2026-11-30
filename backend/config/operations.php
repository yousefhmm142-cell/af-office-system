<?php

return [
    'volts' => 400,
    'power_factor' => 0.8,
    'safe_load_pct' => 85,
    'fuel_critical_days' => 2,
    'fuel_watch_days' => 4,
    'baseline_reports' => 7,
    'fuel_jump' => 1.4,
    'load_jump' => 1.3,
    'supply_drop' => 0.7,
    'report_due_hour' => 12,
    'early_minutes' => 15,
    'exception_days' => 7,
    'visible_exceptions' => 6,
    'task_default_minutes' => 240,
    'hotspot_min_tasks' => 5,
    'maintenance' => ['oil_due_hours' => 250, 'oil_warn_hours' => 230, 'warn_share' => 0.9],
    'health' => [
        'fuel' => [15, 30], 'load' => [10, 20], 'tasks' => [2, 20], 'attendance' => [0.3, 15], 'reports' => [5, 15],
        'stable' => 80, 'watch' => 60,
    ],
];
