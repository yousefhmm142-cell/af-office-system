<?php

namespace App\Support;

use Illuminate\Support\Facades\DB;

/**
 * The company's attendance rules, set by HR from the settings screen. The defaults come from
 * config/access.php; a work schedule's own grace or overtime threshold, when set, wins over these.
 * Nothing here deducts pay: it only decides how a day is read (late, absent, early, overtime).
 */
class AttendancePolicy
{
    public const KEY = 'attendance_policy';

    /** key => validation rules. absent_after is minutes after the shift starts; null means the end of the shift. */
    public const RULES = [
        'grace_minutes' => ['required', 'integer', 'min:0', 'max:120'],
        'out_after_minutes' => ['required', 'integer', 'min:1', 'max:720'],
        'repeat_minutes' => ['required', 'integer', 'min:0', 'max:30'],
        'offline_max_hours' => ['required', 'integer', 'min:1', 'max:168'],
        'absent_after' => ['present', 'nullable', 'integer', 'min:0', 'max:1440'],
        'early_leave_minutes' => ['required', 'integer', 'min:0', 'max:240'],
        'overtime_after_minutes' => ['required', 'integer', 'min:0', 'max:240'],
    ];

    public static function defaults(): array
    {
        return array_intersect_key(config('access.attendance'), self::RULES);
    }

    public static function get(): array
    {
        if (app()->bound('attendance.policy')) {
            return app('attendance.policy');
        }
        $stored = DB::table('app_settings')->where('key', self::KEY)->value('value');
        $policy = array_replace(self::defaults(), array_intersect_key(json_decode((string) $stored, true) ?: [], self::RULES));
        app()->instance('attendance.policy', $policy);

        return $policy;
    }

    public static function value(string $key): mixed
    {
        return self::get()[$key];
    }

    public static function save(array $policy, ?int $by): array
    {
        $policy = array_intersect_key($policy, self::RULES);
        DB::table('app_settings')->updateOrInsert(['key' => self::KEY], ['value' => json_encode($policy), 'updated_by' => $by, 'updated_at' => now(), 'created_at' => now()]);
        app()->forgetInstance('attendance.policy');

        return self::get();
    }
}
