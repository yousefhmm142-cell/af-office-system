<?php

namespace Tests\Feature;

use App\Models\Role;
use Carbon\CarbonImmutable;
use Illuminate\Support\Facades\DB;
use Tests\TestCase;

class CommandSeriesTest extends TestCase
{
    private function seedDay(int $branch, int $generator, int $zone, int $by, string $date, string $status = 'approved'): void
    {
        DB::table('generation_reports')->insert([
            'branch_id' => $branch, 'report_date' => $date, 'status' => $status, 'created_by' => $by,
            'figures' => json_encode(['fuel' => [['consumption' => 500]], 'generators' => [
                ['generatorId' => $generator, 'didRun' => true, 'loadUnit' => 'A', 'loads' => [100, 100, 100], 'runHours' => 10],
            ]]),
        ]);
        DB::table('distribution_sheets')->insert([
            'branch_id' => $branch, 'sheet_date' => $date, 'status' => $status, 'created_by' => $by,
            'figures' => json_encode(['zones' => [['zoneId' => $zone, 'supplied' => true, 'runs' => [
                ['start' => '06:00', 'end' => '11:00', 'loadUnit' => 'kW', 'loads' => [50, 50, 50]],
            ]]]]),
        ]);
    }

    private function setUpBranch(): array
    {
        $this->travelTo(CarbonImmutable::parse('2026-11-29 13:00', config('app.business_timezone')));
        $branch = $this->makeBranch('البريج');
        $manager = $this->actAs(Role::MANAGEMENT);
        $generator = DB::table('generation_generators')->insertGetId(['branch_id' => $branch->id, 'name' => 'مولد 1', 'brand' => 'تجريبي', 'capacity_kva' => 100]);
        $zone = DB::table('distribution_zones')->insertGetId(['branch_id' => $branch->id, 'name' => 'منطقة 1', 'is_active' => true]);
        $this->seedDay($branch->id, $generator, $zone, $manager->id, '2026-11-27');
        $this->seedDay($branch->id, $generator, $zone, $manager->id, '2026-11-28', 'submitted');
        $this->seedDay($branch->id, $generator, $zone, $manager->id, '2026-11-26', 'draft');

        return [$branch, $manager];
    }

    public function test_center_gives_each_branch_fourteen_days_with_empty_days_null(): void
    {
        [$branch] = $this->setUpBranch();
        $row = collect($this->getJson('/api/command/center')->assertOk()->json('gm.generation'))->firstWhere('branch_id', $branch->id);
        $this->assertSame(['generation' => 'ك.و.س', 'distribution' => 'ك.و.س'], $row['units']);
        $this->assertCount(14, $row['series']);
        $this->assertSame('2026-11-16', $row['series'][0]['date']);
        $this->assertSame('2026-11-29', $row['series'][13]['date']);
        $days = collect($row['series'])->keyBy('date');
        // 400 V × √3 × 100 A × 0.8 × 10 h ≈ 554 kWh; 50 kW × 5 h = 250 kWh.
        $this->assertEquals(554, $days['2026-11-27']['generation']);
        $this->assertEquals(250, $days['2026-11-28']['distribution']);
        $this->assertNull($days['2026-11-26']['generation']);
        $this->assertNull($days['2026-11-29']['distribution']);
        $this->assertSame(['date', 'generation', 'distribution'], array_keys($row['series'][0]));
    }

    public function test_branch_operations_shape_and_totals(): void
    {
        [$branch] = $this->setUpBranch();
        $res = $this->getJson("/api/command/branches/{$branch->id}/operations?days=7")->assertOk()
            ->assertJsonStructure(['branch' => ['id', 'name'], 'units' => ['generation', 'distribution'],
                'days' => [['date', 'generation', 'distribution', 'fuel_liters', 'peak_load_pct']],
                'totals' => ['generation', 'distribution', 'avg_peak_load_pct', 'reported_days']])
            ->assertJsonCount(7, 'days')->assertJsonPath('days.0.date', '2026-11-23')
            ->assertJsonPath('totals.reported_days', 2);
        $this->assertEquals(1108, $res->json('totals.generation'));
        $this->assertEquals(500, $res->json('totals.distribution'));
        $this->assertEquals(500, $res->json('days.4.fuel_liters'));
        $this->assertNull($res->json('days.0.generation'));
        $this->assertNull($res->json('days.0.peak_load_pct'));
        $this->assertCount(30, $this->getJson("/api/command/branches/{$branch->id}/operations")->assertOk()->json('days'));
        $this->getJson("/api/command/branches/{$branch->id}/operations?days=6")->assertUnprocessable();
        $this->getJson("/api/command/branches/{$branch->id}/operations?days=91")->assertUnprocessable();
        $this->actAs(Role::SUPER_ADMIN);
        $this->getJson("/api/command/branches/{$branch->id}/operations")->assertOk();
    }

    public function test_others_are_refused(): void
    {
        $branch = $this->makeBranch('البريج');
        foreach ([[Role::HR, null], [Role::BRANCH_MANAGER, $branch], [Role::FINANCE, null]] as [$role, $home]) {
            $this->actAs($role, $home);
            $this->getJson("/api/command/branches/{$branch->id}/operations")->assertForbidden();
            $this->getJson('/api/command/operations-overview')->assertForbidden();
            $this->getJson("/api/command/branches/{$branch->id}/home")->assertForbidden();
        }
    }

    public function test_overview_compares_every_branch_day_by_day(): void
    {
        [$branch] = $this->setUpBranch();
        $other = $this->makeBranch('غزة');
        $res = $this->getJson('/api/command/operations-overview?days=7')->assertOk()
            ->assertJsonPath('from', '2026-11-23')->assertJsonPath('to', '2026-11-29');
        $rows = collect($res->json('branches'))->keyBy('id');
        $this->assertCount(7, $rows[$branch->id]['days']);
        $this->assertEquals(1108, $rows[$branch->id]['totals']['generation']);
        $this->assertEquals(500, $rows[$branch->id]['totals']['distribution']);
        $this->assertEquals(1000, $rows[$branch->id]['totals']['fuel_liters']);
        $this->assertSame(2, $rows[$branch->id]['totals']['reported_days']);
        $this->assertSame(0, $rows[$other->id]['totals']['reported_days']);
        $this->assertCount(14, $this->getJson('/api/command/operations-overview')->json('branches.0.days'));
        $this->getJson('/api/command/operations-overview?days=91')->assertUnprocessable();
    }

    public function test_branch_home_matches_the_managers_charts(): void
    {
        [$branch] = $this->setUpBranch();
        $res = $this->getJson("/api/command/branches/{$branch->id}/home")->assertOk()
            ->assertJsonPath('branch.name', 'البريج')
            ->assertJsonStructure(['reports' => [['reportDate', 'status', 'generators']], 'generators' => [['id', 'name', 'capacityKva']], 'sheets', 'waitingReports']);
        // Sent reports only, newest first; the draft stays out.
        $this->assertSame(['2026-11-28', '2026-11-27'], collect($res->json('reports'))->pluck('reportDate')->all());
        $this->assertSame(['2026-11-28'], $res->json('waitingReports'));
    }
}
