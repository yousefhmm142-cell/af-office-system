<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\User;
use App\Services\LeaveBook;
use App\Support\Access;
use App\Support\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/** Leave types (company-wide, set by whoever decides leaves for every branch) and each person's yearly balances. */
class LeaveTypeController extends Controller
{
    public function __construct(private LeaveBook $book) {}

    public function index(Request $request): JsonResponse
    {
        $manage = Access::scope($request->user(), 'leaves.decide') === 'all' || Access::scope($request->user(), 'leaves.final') === 'all';

        return response()->json(['types' => $this->book->types($manage), 'can_manage' => $manage]);
    }

    public function store(Request $request): JsonResponse
    {
        $this->authorizeManage($request);
        $data = $request->validate($this->rules(null));
        $id = DB::table('leave_types')->insertGetId($data + ['created_at' => now(), 'updated_at' => now()]);
        Audit::log('leave_type.created', null, null, ['id' => $id] + $data);

        return response()->json(['type' => $this->book->types(true)->firstWhere('id', $id)], 201);
    }

    public function update(Request $request, int $id): JsonResponse
    {
        $this->authorizeManage($request);
        $old = DB::table('leave_types')->find($id);
        abort_unless($old, 404);
        $data = $request->validate($this->rules($id));
        DB::table('leave_types')->where('id', $id)->update($data + ['updated_at' => now()]);
        Audit::log('leave_type.updated', null, array_intersect_key((array) $old, $data), ['id' => $id] + $data);

        return response()->json(['type' => $this->book->types(true)->firstWhere('id', $id)]);
    }

    public function balances(Request $request): JsonResponse
    {
        $actor = $request->user();
        $data = $request->validate(['user_id' => ['nullable', 'integer'], 'year' => ['nullable', 'integer', 'between:2000,2100']]);
        $user = isset($data['user_id']) ? User::findOrFail($data['user_id']) : $actor;
        abort_unless($user->id === $actor->id || Access::allowsBranch($actor, 'leaves.decide', $user->branch_id)
            || Access::allowsBranch($actor, 'employees.view', $user->branch_id), 403, 'ليست لديك صلاحية على رصيد هذا الموظف.');
        $year = $data['year'] ?? (int) now(config('app.business_timezone'))->year;

        return response()->json([
            'user_id' => $user->id, 'year' => $year,
            'balances' => $this->book->balances([$user->id], $year)[$user->id],
            'can_edit' => $user->id !== $actor->id && Access::allowsBranch($actor, 'leaves.decide', $user->branch_id),
        ]);
    }

    public function setBalances(Request $request, User $user): JsonResponse
    {
        $actor = $request->user();
        abort_unless($user->id !== $actor->id && Access::allowsBranch($actor, 'leaves.decide', $user->branch_id), 403, 'ليست لديك صلاحية على رصيد هذا الموظف.');
        $data = $request->validate([
            'year' => ['required', 'integer', 'between:2000,2100'],
            'balances' => ['required', 'array', 'min:1', 'max:30'],
            'balances.*.type_id' => ['required', 'integer', 'distinct', Rule::exists('leave_types', 'id')],
            'balances.*.entitled' => ['required', 'integer', 'between:0,366'],
            'balances.*.carried' => ['nullable', 'integer', 'between:0,366'],
        ]);
        DB::transaction(function () use ($user, $data) {
            User::whereKey($user->id)->lockForUpdate()->firstOrFail();
            foreach ($data['balances'] as $b) {
                $total = $b['entitled'] + ($b['carried'] ?? 0);
                abort_if($total < $this->book->used($user->id, $b['type_id'], $data['year']), 422, 'الرصيد أقل من الأيام المعتمدة.');
                $where = ['user_id' => $user->id, 'leave_type_id' => $b['type_id'], 'year' => $data['year']];
                $values = ['entitled' => $b['entitled'], 'carried' => $b['carried'] ?? 0, 'updated_at' => now()];
                DB::table('leave_balances')->where($where)->exists()
                    ? DB::table('leave_balances')->where($where)->update($values)
                    : DB::table('leave_balances')->insert($where + $values + ['created_at' => now()]);
            }
            Audit::log('leave.balances', $user, null, $data);
        });

        return response()->json(['user_id' => $user->id, 'year' => $data['year'], 'balances' => $this->book->balances([$user->id], $data['year'])[$user->id]]);
    }

    private function authorizeManage(Request $request): void
    {
        abort_unless(Access::scope($request->user(), 'leaves.decide') === 'all' || Access::scope($request->user(), 'leaves.final') === 'all', 403, 'أنواع الإجازات تضبطها الإدارة أو شؤون الموظفين.');
    }

    private function rules(?int $id): array
    {
        $req = $id ? 'sometimes' : 'required';

        return [
            'name' => [$req, 'string', 'min:2', 'max:60', Rule::unique('leave_types', 'name')->ignore($id)],
            'annual_days' => [$req, 'integer', 'between:0,366'],
            'paid' => [$req, 'boolean'],
            'deducts_balance' => [$req, 'boolean'],
            'active' => ['sometimes', 'boolean'],
            'sort' => ['sometimes', 'integer', 'between:0,1000'],
        ];
    }
}
