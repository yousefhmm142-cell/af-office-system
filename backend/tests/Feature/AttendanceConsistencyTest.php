<?php

namespace Tests\Feature;

use App\Models\AttendanceDay;
use App\Models\Role;
use App\Models\WorkSchedule;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

/** The same person and month show the same attendance numbers on every page that counts them. */
class AttendanceConsistencyTest extends TestCase
{
    public function test_sheet_employee_file_branch_report_and_command_board_agree(): void
    {
        $branch = $this->makeBranch('مخيم 2');
        WorkSchedule::create(['branch_id' => $branch->id, 'name' => 'عادي', 'start_time' => '08:00', 'end_time' => '16:00',
            'grace_minutes' => 10, 'work_days' => [1, 2, 3, 4, 6, 7], 'is_default' => true]);
        $this->travelTo(CarbonImmutable::parse('2026-12-01 09:00', 'Asia/Gaza'));
        $u = $this->makeUser(Role::EMPLOYEE, $branch, ['name' => 'سامي']);
        $u->employee->update(['hire_date' => '2026-01-01']);
        $at = fn (string $d, string $t) => CarbonImmutable::parse("$d $t", 'Asia/Gaza')->utc();
        // On time with stored minutes, late, one without stored minutes, one left without checking out.
        foreach ([['2026-11-01', '08:00', '16:00', 0, 480, 30], ['2026-11-02', '08:30', '16:00', 30, 450, 0],
            ['2026-11-03', '08:00', '17:00', 0, 0, 0], ['2026-11-04', '08:20', null, 20, 0, 0]] as [$d, $in, $out, $late, $worked, $ot]) {
            AttendanceDay::create(['user_id' => $u->id, 'branch_id' => $branch->id, 'date' => $d, 'check_in' => $at($d, $in),
                'check_out' => $out ? $at($d, $out) : null, 'late_minutes' => $late, 'worked_minutes' => $worked, 'overtime_minutes' => $ot, 'is_work_day' => true]);
        }
        $leave = DB::table('leave_requests')->insertGetId(['user_id' => $u->id, 'branch_id' => $branch->id, 'kind' => 'sick', 'starts' => '2026-11-08',
            'ends' => '2026-11-09', 'reason' => 'مرض', 'status' => 'approved', 'created_at' => now(), 'updated_at' => now()]);
        DB::table('leave_days')->insert([['request_id' => $leave, 'date' => '2026-11-08'], ['request_id' => $leave, 'date' => '2026-11-09']]);

        $this->actAs(Role::SUPER_ADMIN);
        $sheet = collect($this->getJson('/api/attendance/matrix?month=2026-11')->assertOk()->json('rows'))->firstWhere('user.id', $u->id)['totals'];
        $file = $this->getJson("/api/employees/{$u->id}/overview?month=2026-11")->assertOk()->json('totals');
        $report = collect($this->getJson("/api/reports?from=2026-11-01&to=2026-11-30&branch_id={$branch->id}")->assertOk()->json('attendance'))->firstWhere('name', 'سامي');
        $board = $this->getJson('/api/command/attendance?from=2026-11-01&to=2026-11-30')->assertOk()->json("totals.{$u->id}");

        // 30 days, Fridays off (4), 4 attended, 2 on leave → 20 absent.
        $this->assertEquals(['present' => 4, 'absent' => 20, 'leave' => 2, 'late' => 2, 'missing' => 1],
            array_intersect_key($sheet, array_flip(['present', 'absent', 'leave', 'late', 'missing'])));
        $this->assertSame(480 + 450 + 540, $sheet['worked_minutes']);
        foreach (['present', 'absent', 'leave', 'late', 'missing', 'late_minutes', 'worked_minutes', 'overtime_minutes'] as $key) {
            $this->assertSame($sheet[$key], $file[$key], "employee file: $key");
        }
        $this->assertSame([$sheet['present'], $sheet['absent'], $sheet['leave'], $sheet['overtime_minutes'], round($sheet['worked_minutes'] / 60, 1)],
            [$report['present'], $report['absent'], $report['leave'], $report['overtime'], $report['hours']]);
        $this->assertSame([$sheet['present'], $sheet['absent'], $sheet['leave'], $sheet['late'], $sheet['missing'], $sheet['late_minutes'], $sheet['worked_minutes']],
            [$board['days'], $board['absent'], $board['leave'], $board['late_days'], $board['missing'], $board['late_minutes'], $board['worked_minutes']]);
        $this->assertSame('absent', collect($this->getJson("/api/employees/{$u->id}/overview?month=2026-11")->json('calendar'))->firstWhere('date', '2026-11-05')['state']);
    }
}
