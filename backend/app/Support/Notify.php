<?php

namespace App\Support;

use App\Models\Role;
use App\Models\User;
use Illuminate\Support\Facades\DB;

/**
 * In-app notices. Who gets one:
 *  - the branch manager(s) of the branch: everything that happens in it;
 *  - super admin, management and HR: important things only;
 *  - anyone named in `to` (the owner of a request that was decided, for example): always.
 * Whoever caused the event is never notified of it.
 */
class Notify
{
    public const KINDS = [
        'leave.requested', 'request.created', 'request.decided', 'leave.decided',
        'report.submitted', 'report.late', 'load.high',
        'payroll.batch_created', 'payroll.batch_approved', 'payroll.objection', 'payroll.objection_resolved',
        'attendance.mass_absence', 'task.overdue', 'employee.status',
    ];

    /**
     * @param  array{title:string, body?:?string, link?:?string, to?:array<int>, dedupe?:?string}  $payload
     */
    /** Whoever runs requests for the whole company (HR and the super admin): incoming requests reach them too. */
    public static function hrDesk(): array
    {
        return User::where('is_active', true)->whereHas('role', fn ($q) => $q->whereIn('key', Role::FULL))->pluck('id')->all();
    }

    public static function event(string $kind, array $payload, ?int $branchId, string $level = 'normal'): int
    {
        $actor = request()?->user()?->id;
        $dedupe = $payload['dedupe'] ?? null;
        if ($dedupe && DB::table('notifications')->where('dedupe', $dedupe)->exists()) {
            return 0;
        }
        $to = collect($payload['to'] ?? []);
        if ($branchId) {
            // Only managers still in service: active accounts whose employee file is not terminated.
            $inService = fn ($q) => $q->where('is_active', true)->whereDoesntHave('employee', fn ($e) => $e->where('status', 'terminated'));
            $to = $to->merge(User::where('branch_id', $branchId)->where($inService)
                ->whereHas('role', fn ($q) => $q->where('key', Role::BRANCH_MANAGER))->pluck('id'))
                ->merge(User::whereIn('id', DB::table('branches')->where('id', $branchId)->whereNotNull('manager_user_id')->select('manager_user_id'))
                    ->where($inService)->pluck('id'));
        }
        if ($level === 'important') {
            $to = $to->merge(User::where('is_active', true)
                ->whereHas('role', fn ($q) => $q->whereIn('key', [Role::SUPER_ADMIN, Role::MANAGEMENT, Role::HR]))->pluck('id'));
        }
        $to = $to->map(fn ($id) => (int) $id)->unique()->reject(fn ($id) => $id === $actor)->values();
        if ($to->isEmpty()) {
            return 0;
        }
        $now = now();
        DB::table('notifications')->insert($to->map(fn ($id) => [
            'user_id' => $id, 'branch_id' => $branchId, 'kind' => $kind, 'level' => $level,
            'title' => mb_substr($payload['title'], 0, 200), 'body' => isset($payload['body']) ? mb_substr((string) $payload['body'], 0, 500) : null,
            'link' => $payload['link'] ?? null, 'dedupe' => $dedupe, 'created_at' => $now,
        ])->all());

        return $to->count();
    }
}
