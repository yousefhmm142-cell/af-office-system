<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\BranchModule;
use App\Support\Access;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class OperationsReportController extends Controller
{
    public function show(Request $request, Branch $branch, string $module, string $date): JsonResponse
    {
        $actor = $request->user();
        abort_unless(in_array($actor->role?->key, ['management', 'super_admin', 'hr'], true)
            && Access::allowsBranch($actor, 'attendance.view', $branch->id), 403);
        abort_unless($branch->is_active && ! BranchModule::where('branch_id', $branch->id)
            ->where('module', $module)->where('is_enabled', false)->exists(), 404);

        $generation = $module === 'generation';
        $report = DB::table($generation ? 'generation_reports' : 'distribution_sheets')->where('branch_id', $branch->id)
            ->where($generation ? 'report_date' : 'sheet_date', $date)->whereIn('status', ['submitted', 'approved', 'returned'])->first();
        abort_unless($report, 404);
        $figures = json_decode($report->figures, true) ?? [];
        $figures['names'] = $generation ? [
            'generators' => DB::table('generation_generators')->where('branch_id', $branch->id)->pluck('name', 'id'),
            'fuel' => DB::table('generation_fuel_types')->where('branch_id', $branch->id)->pluck('name', 'id'),
        ] : ['zones' => DB::table('distribution_zones')->where('branch_id', $branch->id)->pluck('name', 'id')];

        return response()->json(['status' => $report->status, 'figures' => $figures]);
    }
}
