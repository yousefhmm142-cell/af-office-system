<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Support\AttendancePolicy;
use App\Support\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;

/** HR sets the company's attendance rules. Reading them never changes anyone's pay. */
class AttendancePolicyController extends Controller
{
    public function show(): JsonResponse
    {
        return response()->json(['policy' => AttendancePolicy::get(), 'defaults' => AttendancePolicy::defaults()]);
    }

    public function update(Request $request): JsonResponse
    {
        $data = $request->validate(AttendancePolicy::RULES);
        $old = AttendancePolicy::get();
        $policy = AttendancePolicy::save($data, $request->user()->id);
        Audit::log('attendance.policy', null, array_intersect_key($old, $data), $data);

        return response()->json(['policy' => $policy, 'defaults' => AttendancePolicy::defaults()]);
    }
}
