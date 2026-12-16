<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Advance;
use App\Models\Branch;
use App\Models\PayrollAdjustment;
use App\Models\PayrollBatch;
use App\Models\PayrollItem;
use App\Models\PayrollSetting;
use App\Models\Role;
use App\Models\User;
use App\Services\PayrollService;
use App\Support\Access;
use App\Support\Audit;
use App\Support\Notify;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Support\Arr;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;
use Illuminate\Validation\ValidationException;
use Symfony\Component\HttpFoundation\StreamedResponse;

class PayrollController extends Controller
{
    public function __construct(private PayrollService $svc) {}

    // ---------------- Settings ----------------

    public function settings(Request $request): JsonResponse
    {
        $actor = $request->user();
        $all = Access::scope($actor, 'payroll.manage') === 'all';
        $rows = PayrollSetting::query()
            ->when(! $all, fn ($q) => $q->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $actor->branch_id)))
            ->orderByDesc('effective_from')->orderByDesc('id')->limit(100)->get();
        $month = CarbonImmutable::now($this->svc->tz())->format('Y-m');

        return response()->json([
            'settings' => $rows->map(fn ($s) => $this->presentSetting($s)),
            'current' => $this->presentSetting($this->svc->settingsFor($request->integer('branch_id') ?: null, $month)),
        ]);
    }

    public function storeSetting(Request $request): JsonResponse
    {
        $data = $request->validate([
            'branch_id' => ['nullable', 'integer', Rule::exists('branches', 'id')->whereNull('deleted_at')],
            'effective_from' => ['required', 'date_format:Y-m-d'],
            'late_mode' => ['required', Rule::in(PayrollSetting::MODES)],
            'late_value' => ['required', 'numeric', 'min:0', 'max:100000'],
            'absence_mode' => ['required', Rule::in(PayrollSetting::MODES)],
            'absence_value' => ['required', 'numeric', 'min:0', 'max:100000'],
            'overtime_mode' => ['required', Rule::in(PayrollSetting::MODES)],
            'overtime_value' => ['required', 'numeric', 'min:0', 'max:100000'],
            'overtime_cap_hours' => ['nullable', 'integer', 'min:0', 'max:744'],
        ]);
        $this->authorizeBranch($request, 'payroll.manage', $data['branch_id'] ?? null);
        // A change never reaches back into months already approved.
        $locked = PayrollBatch::whereIn('status', ['approved', 'paid'])->where('is_final', true)
            ->where('month', '>=', substr($data['effective_from'], 0, 7))
            ->when($data['branch_id'] ?? null, fn ($q, $b) => $q->where(fn ($w) => $w->whereNull('branch_id')->orWhere('branch_id', $b)))
            ->exists();
        if ($locked) {
            throw ValidationException::withMessages(['effective_from' => 'يوجد شهر معتمد بعد هذا التاريخ. اختر تاريخاً بعد آخر شهر معتمد.']);
        }
        $data['late_mode'] = $data['absence_mode'] = 'none';
        $data['late_value'] = $data['absence_value'] = 0;
        $setting = PayrollSetting::create($data + ['created_by' => $request->user()->id]);
        Audit::log('payroll.settings', $setting, null, $data, null, $setting->branch_id);

        return response()->json(['setting' => $this->presentSetting($setting)], 201);
    }

    // ---------------- Deductions and bonuses ----------------

    public function adjustments(Request $request): JsonResponse
    {
        $data = $request->validate(['month' => ['nullable', 'date_format:Y-m'], 'user_id' => ['nullable', 'integer']]);
        $q = Access::limit(PayrollAdjustment::query(), $request->user(), 'payroll.manage')
            ->with('user:id,name', 'batch:id,title,status')
            ->when($data['month'] ?? null, fn ($q, $m) => $q->where('month', $m))
            ->when($data['user_id'] ?? null, fn ($q, $u) => $q->where('user_id', $u))
            ->orderByDesc('id')->limit(500);

        return response()->json(['adjustments' => $q->get()->map(fn ($a) => $this->presentAdjustment($a))]);
    }

    public function storeAdjustment(Request $request): JsonResponse
    {
        $data = $request->validate([
            'user_id' => ['required', 'integer', Rule::exists('users', 'id')->whereNull('deleted_at')],
            'type' => ['required', Rule::in(['deduction', 'bonus'])],
            'month' => ['required', 'date_format:Y-m'],
            'amount' => ['required', 'numeric', 'min:0.01', 'max:1000000'],
            'reason' => ['required', 'string', 'min:2', 'max:300'],
        ]);
        $target = User::findOrFail($data['user_id']);
        $this->authorizeBranch($request, 'payroll.manage', $target->branch_id);
        if ($data['type'] === 'deduction') {
            abort_unless(Access::allowsBranch($request->user(), 'payroll.deductions', $target->branch_id), 403, 'قرار الخصم لمن يملك صلاحية خصومات الرواتب.');
        }
        $adj = PayrollAdjustment::create($data + ['branch_id' => $target->branch_id, 'created_by' => $request->user()->id]);
        Audit::log('payroll.adjustment_added', $target, null, ['type' => $adj->type, 'amount' => $adj->amount, 'month' => $adj->month], $adj->reason, $target->branch_id);

        return response()->json(['adjustment' => $this->presentAdjustment($adj->load('user:id,name'))], 201);
    }

    public function destroyAdjustment(Request $request, PayrollAdjustment $adjustment): JsonResponse
    {
        $this->authorizeBranch($request, 'payroll.manage', $adjustment->branch_id);
        if ($adjustment->batch && $adjustment->batch->status !== 'draft') {
            abort(422, 'هذا البند صُرف ضمن دفعة معتمدة ولا يمكن حذفه.');
        }
        $adjustment->delete();
        Audit::log('payroll.adjustment_deleted', $adjustment, ['type' => $adjustment->type, 'amount' => $adjustment->amount], null, null, $adjustment->branch_id);

        return response()->json(['ok' => true]);
    }

    // ---------------- Advances ----------------

    public function advances(Request $request): JsonResponse
    {
        $q = Access::limit(Advance::query(), $request->user(), 'payroll.manage')->with('user:id,name')->orderByDesc('id')->limit(500);

        return response()->json(['advances' => $q->get()->map(fn ($a) => $this->presentAdvance($a))]);
    }

    public function storeAdvance(Request $request): JsonResponse
    {
        $data = $request->validate([
            'user_id' => ['required', 'integer', Rule::exists('users', 'id')->whereNull('deleted_at')],
            'amount' => ['required', 'numeric', 'min:1', 'max:1000000'],
            'installment' => ['required', 'numeric', 'min:1', 'lte:amount'],
            'start_month' => ['required', 'date_format:Y-m'],
            'reason' => ['nullable', 'string', 'max:300'],
        ]);
        $target = User::findOrFail($data['user_id']);
        $this->authorizeBranch($request, 'payroll.manage', $target->branch_id);
        $adv = Advance::create($data + ['branch_id' => $target->branch_id, 'created_by' => $request->user()->id]);
        Audit::log('payroll.advance_added', $target, null, ['amount' => $adv->amount, 'installment' => $adv->installment], $adv->reason, $target->branch_id);

        return response()->json(['advance' => $this->presentAdvance($adv->load('user:id,name'))], 201);
    }

    public function destroyAdvance(Request $request, Advance $advance): JsonResponse
    {
        $this->authorizeBranch($request, 'payroll.manage', $advance->branch_id);
        $locked = $advance->payments()->whereHas('batch', fn ($q) => $q->where('status', '!=', 'draft'))->exists();
        if ($locked) {
            abort(422, 'بدأ تسديد هذه السلفة في دفعة معتمدة، فلا يمكن حذفها.');
        }
        $advance->delete();
        Audit::log('payroll.advance_deleted', $advance, ['amount' => $advance->amount], null, null, $advance->branch_id);

        return response()->json(['ok' => true]);
    }

    // ---------------- Batches ----------------

    public function batches(Request $request): JsonResponse
    {
        $q = Access::limit(PayrollBatch::query(), $request->user(), 'payroll.view')
            ->with('branch:id,name', 'creator:id,name', 'approver:id,name')
            ->when($request->query('month'), fn ($q, $m) => $q->where('month', $m))
            ->orderByDesc('month')->orderByDesc('id')->limit(200);

        return response()->json(['batches' => $q->get()->map(fn ($b) => $this->presentBatch($b))]);
    }

    /** How much of a month is already planned, so the screen can suggest the rest. */
    public function plan(Request $request): JsonResponse
    {
        $data = $request->validate(['month' => ['required', 'date_format:Y-m'], 'branch_id' => ['nullable', 'integer'],
            'branch_ids' => ['sometimes', 'array', 'max:30'], 'branch_ids.*' => ['integer']]);
        // Several branches at once: one batch each, so what is left is the least left among them.
        if (! empty($data['branch_ids'])) {
            $plans = collect($data['branch_ids'])->map(fn ($id) => $this->plan(new Request(['month' => $data['month'], 'branch_id' => $id]))->getData(true));

            return response()->json([
                'used' => $plans->max('used'), 'left' => $plans->min('left'), 'employees' => $plans->sum('employees'),
                'fixed_total' => round($plans->sum('fixed_total'), 2), 'by_attendance' => $plans->sum('by_attendance'),
            ]);
        }
        $used = $this->usedPercent($data['month'], $data['branch_id'] ?? null);
        $draft = new PayrollBatch(['month' => $data['month'], 'branch_id' => $data['branch_id'] ?? null, 'percent' => 100]);

        $people = $this->svc->eligible($draft);
        $fixed = $people->filter(fn ($u) => in_array($u->employee->salary_type, ['monthly', 'contract'], true));

        return response()->json([
            'used' => $used, 'left' => max(0, 100 - $used), 'employees' => $people->count(),
            // For the summary: the full month of fixed salaries (a batch pays its share of this),
            // and how many are paid by attendance, which only the calculation can tell.
            'fixed_total' => round((float) $fixed->sum(fn ($u) => (float) $u->employee->salary_amount), 2),
            'by_attendance' => $people->count() - $fixed->count(),
        ]);
    }

    public function storeBatch(Request $request): JsonResponse
    {
        $data = $request->validate([
            'month' => ['required', 'date_format:Y-m'],
            'advance_ids' => ['sometimes', 'array'],
            'advance_ids.*' => ['integer', 'distinct', Rule::exists('advances', 'id')],
            'percent' => ['required', 'numeric', 'min:1', 'max:100'],
            'branch_id' => ['nullable', 'integer', Rule::exists('branches', 'id')->whereNull('deleted_at')],
            'title' => ['nullable', 'string', 'max:120'],
            // Other months paid in the same batch, e.g. the rest of last month.
            'extra_parts' => ['sometimes', 'array', 'max:5'],
            'extra_parts.*.month' => ['required', 'date_format:Y-m', 'distinct'],
            'extra_parts.*.percent' => ['required', 'numeric', 'min:1', 'max:100'],
            // How the money goes out: a percent or an amount for each method; the rest goes by each person's own method.
            'payment_split' => ['sometimes', 'array', 'max:3'],
            'payment_split.*.method' => ['required', Rule::in(['wallet', 'cash', 'bank'])],
            'payment_split.*.percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'payment_split.*.amount' => ['nullable', 'numeric', 'min:0', 'max:1000000'],
            // Some branches, not all: one batch for each, in one go.
            'branch_ids' => ['sometimes', 'array', 'max:30'],
            'branch_ids.*' => ['integer', 'distinct', Rule::exists('branches', 'id')->whereNull('deleted_at')],
        ]);
        if (! empty($data['branch_ids'])) {
            $batches = DB::transaction(fn () => collect($data['branch_ids'])->map(function ($id) use ($request, $data) {
                $one = ['branch_id' => $id, 'advance_ids' => Advance::whereIn('id', $data['advance_ids'] ?? [])->where('branch_id', $id)->pluck('id')->all()] + $data;

                return $this->createBatch($request, $one, Branch::find($id)?->name);
            }));

            return response()->json(['batch' => $batches->first(), 'batches' => $batches->values()], 201);
        }

        return response()->json(['batch' => $this->createBatch($request, $data)], 201);
    }

    /** One batch for one branch (or all of them), checked, created and calculated. */
    private function createBatch(Request $request, array $data, ?string $branchName = null): array
    {
        $in = $branchName ? ' (فرع '.$branchName.')' : '';
        $this->authorizeBranch($request, 'payroll.manage', $data['branch_id'] ?? null);
        $this->checkSplit($data['payment_split'] ?? []);
        $extra = [];
        foreach ($data['extra_parts'] ?? [] as $i => $part) {
            if ($part['month'] === $data['month']) {
                throw ValidationException::withMessages(["extra_parts.$i.month" => 'هذا الشهر هو شهر الدفعة نفسه.']);
            }
            $usedThere = $this->usedPercent($part['month'], $data['branch_id'] ?? null);
            if ($usedThere + $part['percent'] > 100.001) {
                throw ValidationException::withMessages(["extra_parts.$i.percent" => 'مجموع دفعات '.$this->monthName($part['month']).$in.' يتجاوز 100%. المتبقي: '.max(0, 100 - $usedThere).'%.']);
            }
            $extra[] = ['month' => $part['month'], 'percent' => (float) $part['percent'], 'is_final' => abs($usedThere + $part['percent'] - 100) < 0.001];
        }
        $used = $this->usedPercent($data['month'], $data['branch_id'] ?? null);
        if ($used + $data['percent'] > 100.001) {
            throw ValidationException::withMessages(['percent' => 'مجموع دفعات هذا الشهر'.$in.' يتجاوز 100%. المتبقي: '.max(0, 100 - $used).'%.']);
        }
        $ids = $data['advance_ids'] ?? [];
        if ($ids) {
            abort_unless(Access::allowsBranch($request->user(), 'payroll.deductions', $data['branch_id'] ?? null), 403, 'اختيار أقساط السلف لمن يملك صلاحية خصومات الرواتب.');
            $valid = Advance::whereIn('id', $ids)->where('start_month', '<=', $data['month'])
                ->when($data['branch_id'] ?? null, fn ($q, $id) => $q->where('branch_id', $id))->count();
            abort_unless($valid === count($ids), 422, 'تأكد من شهر السلفة وفرع الموظف.');
        }
        $final = abs($used + $data['percent'] - 100) < 0.001;
        $n = PayrollBatch::where('month', $data['month'])->where('branch_id', $data['branch_id'] ?? null)->count() + 1;
        $batch = PayrollBatch::create([
            'month' => $data['month'], 'percent' => $data['percent'], 'branch_id' => $data['branch_id'] ?? null, 'is_final' => $final, 'status' => 'draft',
            'advance_ids' => $ids, 'extra_parts' => $extra ?: null, 'payment_split' => ($data['payment_split'] ?? null) ?: null,
            'title' => ($data['title'] ?? null) ?: 'رواتب '.collect([$data['month'], ...array_column($extra, 'month')])->sort()->map(fn ($m) => $this->monthName($m))->join(' و')." · الدفعة {$n}", 'created_by' => $request->user()->id,
        ]);
        $batch = $this->svc->calculate($batch);
        Audit::log('payroll.batch_created', $batch, null, ['month' => $batch->month, 'percent' => $batch->percent, 'total' => $batch->total_net], null, $batch->branch_id);
        Notify::event('payroll.batch_created', ['title' => 'دفعة رواتب جديدة بانتظار الاعتماد: '.$batch->title, 'link' => '/payroll/'.$batch->id], $batch->branch_id, 'important');

        return $this->presentBatch($batch->load('branch:id,name', 'creator:id,name'));
    }

    public function showBatch(Request $request, PayrollBatch $batch): JsonResponse
    {
        $this->authorizeBranch($request, 'payroll.view', $batch->branch_id, true);
        $items = $batch->items()->with('user:id,name')->get()->sortBy('user.name')->values();

        return response()->json([
            'batch' => $this->presentBatch($batch->load('branch:id,name', 'creator:id,name', 'approver:id,name')),
            'items' => $items->map(fn ($i) => $this->presentItem($i)),
            'can' => [
                'manage' => $this->allowed($request, 'payroll.manage', $batch->branch_id),
                'approve' => $this->allowed($request, 'payroll.approve', $batch->branch_id),
            ],
        ]);
    }

    public function recalculate(Request $request, PayrollBatch $batch): JsonResponse
    {
        $this->authorizeBranch($request, 'payroll.manage', $batch->branch_id);
        $this->svc->calculate($batch);

        return $this->showBatch($request, $batch->fresh());
    }

    public function approve(Request $request, PayrollBatch $batch): JsonResponse
    {
        $this->authorizeBranch($request, 'payroll.approve', $batch->branch_id);
        abort_unless($batch->status === 'draft', 422, 'الدفعة معتمدة من قبل.');
        DB::transaction(function () use ($batch, $request) {
            $batch = PayrollBatch::whereKey($batch->id)->lockForUpdate()->firstOrFail();
            abort_unless($batch->status === 'draft', 422, 'الدفعة معتمدة.');
            abort_if($batch->items()->where(function ($q) use ($batch) {
                $q->where('auto_deductions', '>', 0);
                if (! $batch->advance_ids) {
                    $q->orWhere('advance_deduction', '>', 0);
                }
            })->exists(), 422, 'الدفعة تحتوي على خصم تلقائي سابق. أعد حسابها ثم راجع الصافي للاعتماد.');
            $batch->forceFill(['status' => 'approved', 'approved_by' => $request->user()->id, 'approved_at' => now()])->save();
            Audit::log('payroll.batch_approved', $batch, ['status' => 'draft'], ['status' => 'approved', 'total' => $batch->total_net], null, $batch->branch_id);
            Notify::event('payroll.batch_approved', ['title' => 'اعتُمدت دفعة الرواتب: '.$batch->title, 'link' => '/payroll/'.$batch->id], $batch->branch_id, 'important');

        });

        return $this->showBatch($request, $batch->fresh());
    }

    public function markPaid(Request $request, PayrollBatch $batch): JsonResponse
    {
        $this->authorizeBranch($request, 'payroll.manage', $batch->branch_id);
        abort_unless($batch->status === 'approved', 422, 'يجب اعتماد الدفعة قبل تسجيل صرفها.');
        $batch->forceFill(['status' => 'paid', 'paid_by' => $request->user()->id, 'paid_at' => now()])->save();
        Audit::log('payroll.batch_paid', $batch, ['status' => 'approved'], ['status' => 'paid'], null, $batch->branch_id);

        return $this->showBatch($request, $batch);
    }

    public function destroyBatch(Request $request, PayrollBatch $batch): JsonResponse
    {
        $this->authorizeBranch($request, 'payroll.manage', $batch->branch_id);
        abort_unless($batch->status === 'draft', 422, 'لا يمكن حذف دفعة معتمدة.');
        DB::transaction(function () use ($batch) {
            PayrollAdjustment::where('batch_id', $batch->id)->update(['batch_id' => null]);
            $batch->delete();
        });
        Audit::log('payroll.batch_deleted', $batch, ['title' => $batch->title], null, null, $batch->branch_id);

        return response()->json(['ok' => true]);
    }

    /** The transfer sheet for Excel (CSV with Arabic-safe encoding). */
    public function export(Request $request, PayrollBatch $batch): StreamedResponse
    {
        $this->authorizeBranch($request, 'payroll.view', $batch->branch_id, true);
        $items = $batch->items()->with('user:id,name')->get()->sortBy('user.name');
        $name = "payroll-{$batch->month}-{$batch->id}.csv";

        return response()->streamDownload(function () use ($items) {
            $out = fopen('php://output', 'w');
            fwrite($out, "\xEF\xBB\xBF");
            fputcsv($out, ['الاسم', 'رقم الهوية', 'رقم الجوال', 'طريقة الصرف', 'المحفظة / البنك', 'رقم الحساب', 'اسم صاحب الحساب', 'هوية صاحب الحساب', 'جوال صاحب الحساب', 'الأساسي', 'الإضافي', 'المكافآت', 'خصم الحضور', 'خصومات أخرى', 'قسط السلفة', 'الصافي (شيكل)']);
            foreach ($items as $i) {
                $p = $i->payment ?? [];
                fputcsv($out, [
                    $i->user?->name, $p['national_id'] ?? '', $p['phone'] ?? '',
                    ($p['method'] ?? '') === 'bank' ? 'حساب بنكي' : (($p['method'] ?? '') === 'wallet' ? 'محفظة' : ''),
                    $p['provider'] ?? '', $p['account_number'] ?? '', $p['holder_name'] ?? '', $p['holder_national_id'] ?? '', $p['holder_phone'] ?? '',
                    $i->base, $i->overtime, $i->bonuses, $i->auto_deductions, $i->manual_deductions, $i->advance_deduction, $i->net,
                ]);
            }
            fclose($out);
        }, $name, ['Content-Type' => 'text/csv; charset=UTF-8']);
    }

    /**
     * The three payroll sheets for one batch:
     *  1. per branch: who is paid and how much (one sheet for each branch);
     *  2. totals: per branch, per department, per payment account (wallet or bank);
     *  3. transfers: what goes to each person's account, grouped by provider.
     * Figures are the batch's own lines; the account details are the snapshot taken when the batch was worked out.
     */
    public function sheets(Request $request, PayrollBatch $batch): JsonResponse
    {
        $this->authorizeBranch($request, 'payroll.view', $batch->branch_id, true);
        $items = $batch->items()->with('user:id,name,branch_id', 'user.employee:id,user_id,job_title,department_id', 'user.employee.department:id,name', 'branch:id,name')->get();
        $money = fn ($v) => round((float) $v, 2);
        $line = fn (PayrollItem $i) => [
            'user_id' => $i->user_id, 'name' => $i->user?->name, 'job_title' => $i->user?->employee?->job_title,
            'department' => $i->user?->employee?->department?->name, 'salary_type' => $i->salary_type, 'salary_amount' => $money($i->salary_amount),
            'base' => $money($i->base), 'overtime' => $money($i->overtime), 'bonuses' => $money($i->bonuses),
            'deductions' => $money($i->auto_deductions + $i->manual_deductions), 'advance' => $money($i->advance_deduction), 'net' => $money($i->net),
        ];
        $sum = fn ($rows) => [
            'count' => $rows->count(),
            'base' => $money($rows->sum('base')), 'overtime' => $money($rows->sum('overtime')), 'bonuses' => $money($rows->sum('bonuses')),
            'deductions' => $money($rows->sum(fn ($i) => $i->auto_deductions + $i->manual_deductions)), 'advance' => $money($rows->sum('advance_deduction')), 'net' => $money($rows->sum('net')),
        ];

        // 1. one sheet per branch
        $branches = $items->groupBy(fn ($i) => $i->branch_id ?? 0)->map(fn ($rows, $id) => [
            'branch_id' => $id ?: null, 'branch' => $rows->first()->branch?->name ?? 'الإدارة العامة',
            'rows' => $rows->sortBy(fn ($i) => $i->user?->name)->map($line)->values(), 'total' => $sum($rows),
        ])->sortBy('branch')->values();

        // 3. transfers
        $account = function (PayrollItem $i) {
            $p = $i->payment ?? [];
            return [
                'method' => $p['method'] ?? null, 'provider' => $p['provider'] ?? null, 'account_number' => $p['account_number'] ?? null,
                'holder_name' => $p['holder_name'] ?? null, 'holder_national_id' => $p['holder_national_id'] ?? null, 'holder_phone' => $p['holder_phone'] ?? null,
            ];
        };
        $payable = $items->filter(fn ($i) => (float) $i->net > 0);
        $missing = $payable->filter(fn ($i) => empty(($i->payment ?? [])['account_number']) || empty(($i->payment ?? [])['provider']));
        $transfers = $payable->groupBy(fn ($i) => trim((string) (($i->payment ?? [])['provider'] ?? '')) ?: 'بدون حساب مسجّل')->map(fn ($rows, $provider) => [
            'provider' => $provider, 'method' => ($rows->first()->payment ?? [])['method'] ?? null,
            'rows' => $rows->sortBy(fn ($i) => $i->user?->name)->map(fn ($i) => ['user_id' => $i->user_id, 'name' => $i->user?->name, 'branch' => $i->branch?->name, 'amount' => $money($i->net)] + $account($i))->values(),
            'count' => $rows->count(), 'total' => $money($rows->sum('net')),
        ])->sortByDesc('total')->values();

        // 2. totals
        $totals = [
            'by_branch' => $branches->map(fn ($b) => ['branch' => $b['branch']] + $b['total'])->values(),
            'by_department' => $items->groupBy(fn ($i) => $i->user?->employee?->department?->name ?? 'بدون قسم')->map(fn ($rows, $d) => ['department' => $d] + $sum($rows))->sortBy('department')->values(),
            'by_account' => $transfers->map(fn ($t) => ['provider' => $t['provider'], 'method' => $t['method'], 'count' => $t['count'], 'total' => $t['total']])->values(),
            'all' => $sum($items),
        ];

        return response()->json([
            'batch' => $this->presentBatch($batch->load('branch:id,name')),
            'branches' => $branches, 'totals' => $totals, 'transfers' => $transfers,
            'missing_accounts' => $missing->map(fn ($i) => ['user_id' => $i->user_id, 'name' => $i->user?->name, 'branch' => $i->branch?->name])->values(),
        ]);
    }

    // ---------------- The employee's own pay ----------------

    /** Changes for one person in a draft batch: how their pay is split, or a daily wage for this batch. */
    public function updateItem(Request $request, PayrollBatch $batch, User $user): JsonResponse
    {
        $item = $this->lineOf($batch, $user);
        $this->authorizeBranch($request, 'payroll.manage', $batch->branch_id);
        abort_unless($batch->status === 'draft', 422, 'لا يمكن تعديل دفعة معتمدة.');
        $data = $request->validate([
            'split' => ['present', 'nullable', 'array', 'max:3'],
            'split.*.method' => ['required', Rule::in(['wallet', 'cash', 'bank'])],
            'split.*.percent' => ['nullable', 'numeric', 'min:0', 'max:100'],
            'split.*.amount' => ['nullable', 'numeric', 'min:0', 'max:1000000'],
            'daily' => ['present', 'nullable', 'array'],
            'daily.days' => ['required_with:daily', 'numeric', 'min:0', 'max:62'],
            'daily.rate' => ['required_with:daily', 'numeric', 'min:0', 'max:10000'],
        ]);
        $this->checkSplit($data['split'] ?? []);
        $all = $batch->overrides ?? [];
        $own = array_filter(['split' => $data['split'] ?: null, 'daily' => $data['daily'] ?: null]);
        if ($own) {
            $all[(string) $item->user_id] = $own;
        } else {
            unset($all[(string) $item->user_id]);
        }
        $batch->forceFill(['overrides' => $all ?: null])->save();
        Audit::log('payroll.item_changed', $item->user, null, $own, null, $batch->branch_id);

        return $this->freshLine($batch, $item->user_id);
    }

    /** A new advance for this person only, with its first instalment taken in this batch. */
    public function itemAdvance(Request $request, PayrollBatch $batch, User $user): JsonResponse
    {
        $item = $this->lineOf($batch, $user);
        $this->authorizeBranch($request, 'payroll.manage', $batch->branch_id);
        abort_unless(Access::allowsBranch($request->user(), 'payroll.deductions', $batch->branch_id), 403, 'قرار السلف لمن يملك صلاحية خصومات الرواتب.');
        abort_unless($batch->status === 'draft', 422, 'لا يمكن تعديل دفعة معتمدة.');
        $data = $request->validate([
            'amount' => ['required', 'numeric', 'min:1', 'max:1000000'],
            'installment' => ['required', 'numeric', 'min:1', 'lte:amount'],
            'reason' => ['nullable', 'string', 'max:300'],
        ]);
        $adv = Advance::create($data + ['user_id' => $item->user_id, 'branch_id' => $item->user->branch_id, 'start_month' => $batch->month, 'created_by' => $request->user()->id]);
        $batch->forceFill(['advance_ids' => [...($batch->advance_ids ?? []), $adv->id]])->save();
        Audit::log('payroll.advance_added', $item->user, null, ['amount' => $adv->amount, 'installment' => $adv->installment, 'batch' => $batch->id], $adv->reason, $batch->branch_id);

        return $this->freshLine($batch, $item->user_id);
    }

    /** Takes (or stops taking) an instalment of one of this person's advances in this batch. */
    public function itemAdvanceToggle(Request $request, PayrollBatch $batch, User $user, Advance $advance): JsonResponse
    {
        $item = $this->lineOf($batch, $user);
        $this->authorizeBranch($request, 'payroll.manage', $batch->branch_id);
        abort_unless(Access::allowsBranch($request->user(), 'payroll.deductions', $batch->branch_id), 403, 'قرار السلف لمن يملك صلاحية خصومات الرواتب.');
        abort_unless($batch->status === 'draft' && $advance->user_id === $item->user_id, 422);
        $ids = collect($batch->advance_ids ?? []);
        $ids = $ids->contains($advance->id) ? $ids->reject(fn ($id) => $id === $advance->id) : $ids->push($advance->id);
        $batch->forceFill(['advance_ids' => $ids->values()->all()])->save();

        return $this->freshLine($batch, $item->user_id);
    }

    /** A deduction or a bonus for this person only, in one of the months the batch pays. */
    public function itemAdjustment(Request $request, PayrollBatch $batch, User $user): JsonResponse
    {
        $item = $this->lineOf($batch, $user);
        $this->authorizeBranch($request, 'payroll.manage', $batch->branch_id);
        abort_unless($batch->status === 'draft', 422, 'لا يمكن تعديل دفعة معتمدة.');
        $data = $request->validate([
            'type' => ['required', Rule::in(['deduction', 'bonus'])],
            'amount' => ['required', 'numeric', 'min:0.01', 'max:1000000'],
            'reason' => ['required', 'string', 'min:2', 'max:300'],
        ]);
        if ($data['type'] === 'deduction') {
            abort_unless(Access::allowsBranch($request->user(), 'payroll.deductions', $batch->branch_id), 403, 'قرار الخصم لمن يملك صلاحية خصومات الرواتب.');
        }
        PayrollAdjustment::create($data + ['user_id' => $item->user_id, 'branch_id' => $item->user->branch_id, 'month' => $batch->month, 'created_by' => $request->user()->id]);
        Audit::log('payroll.adjustment_added', $item->user, null, ['type' => $data['type'], 'amount' => $data['amount'], 'batch' => $batch->id], $data['reason'], $batch->branch_id);

        return $this->freshLine($batch, $item->user_id);
    }

    /** Removes a deduction or bonus that this batch has taken for one person. */
    public function itemAdjustmentRemove(Request $request, PayrollBatch $batch, User $user, PayrollAdjustment $adjustment): JsonResponse
    {
        $item = $this->lineOf($batch, $user);
        $this->authorizeBranch($request, 'payroll.manage', $batch->branch_id);
        abort_unless($batch->status === 'draft' && $adjustment->user_id === $item->user_id && $adjustment->batch_id === $batch->id, 422);
        Audit::log('payroll.adjustment_removed', $item->user, ['type' => $adjustment->type, 'amount' => $adjustment->amount], null, $adjustment->reason, $batch->branch_id);
        $adjustment->delete();

        return $this->freshLine($batch, $item->user_id);
    }

    /** One person's sheet in a batch: their line plus what can be changed for them. */
    public function showItem(Request $request, PayrollBatch $batch, User $user): JsonResponse
    {
        $this->authorizeBranch($request, 'payroll.view', $batch->branch_id, true);

        return response()->json($this->itemSheet($batch, $this->lineOf($batch, $user)));
    }

    private function lineOf(PayrollBatch $batch, User $user): PayrollItem
    {
        return PayrollItem::where('batch_id', $batch->id)->where('user_id', $user->id)->with('user')->firstOrFail();
    }

    private function freshLine(PayrollBatch $batch, int $userId): JsonResponse
    {
        $batch = $this->svc->recalculateUser($batch, User::findOrFail($userId));
        $item = PayrollItem::where('batch_id', $batch->id)->where('user_id', $userId)->firstOrFail();

        return response()->json($this->itemSheet($batch, $item));
    }

    private function itemSheet(PayrollBatch $batch, PayrollItem $item): array
    {
        $ids = $batch->advance_ids ?? [];

        return [
            'batch' => $this->presentBatch($batch->loadMissing('branch:id,name')),
            'item' => $this->presentItem($item->loadMissing('user:id,name')),
            'override' => ($batch->overrides ?? [])[(string) $item->user_id] ?? null,
            'adjustments' => PayrollAdjustment::where('batch_id', $batch->id)->where('user_id', $item->user_id)->get()
                ->map(fn ($a) => ['id' => $a->id, 'type' => $a->type, 'amount' => (float) $a->amount, 'reason' => $a->reason, 'month' => $a->month]),
            'advances' => Advance::where('user_id', $item->user_id)->get()->map(fn ($a) => $this->presentAdvance($a) + ['in_batch' => in_array($a->id, $ids, true)])
                ->filter(fn ($a) => $a['in_batch'] || $a['remaining'] > 0)->values(),
            'methods' => PayrollBatch::METHODS,
        ];
    }

    private function checkSplit(array $rules): void
    {
        foreach ($rules as $i => $r) {
            if (($r['percent'] ?? null) === null && ($r['amount'] ?? null) === null) {
                throw ValidationException::withMessages(["split.$i" => 'حدّد نسبة أو مبلغاً لكل طريقة صرف.']);
            }
        }
        if (collect($rules)->sum(fn ($r) => (float) ($r['percent'] ?? 0)) > 100.001) {
            throw ValidationException::withMessages(['split' => 'مجموع النسب أكثر من 100%.']);
        }
    }

    public function mine(Request $request): JsonResponse
    {
        $items = PayrollItem::where('user_id', $request->user()->id)
            ->whereHas('batch', fn ($q) => $q->whereIn('status', ['approved', 'paid']))
            ->with('batch')->get()->sortByDesc(fn ($i) => $i->batch->month.sprintf('%010d', $i->batch->id))->values();
        // Every advance the person took, the settled ones too, so the payslip page shows the whole story.
        $advances = Advance::where('user_id', $request->user()->id)->orderByDesc('id')->get()->map(fn ($a) => $this->presentAdvance($a))->values();

        return response()->json([
            // The batch as the employee sees it: its name and state, not the whole payroll's total or headcount.
            'items' => $items->map(fn ($i) => $this->presentItem($i) + ['batch' => Arr::except($this->presentBatch($i->batch), ['total_net', 'employees_count', 'created_by', 'approved_by'])]),
            'advances' => $advances,
        ]);
    }

    /** The employee confirms they saw their approved payslip. */
    public function acknowledge(Request $request, PayrollItem $item): JsonResponse
    {
        $this->ownSlip($request, $item);
        if (! $item->acknowledged_at) {
            $item->forceFill(['acknowledged_at' => now()])->save();
            Audit::log('payroll.acknowledged', $item, null, ['item_id' => $item->id], null, $item->branch_id);
        }

        return response()->json(['item' => $this->presentItem($item->fresh())]);
    }

    /** The employee objects to a payslip; whoever runs payroll in the branch answers it. */
    public function objection(Request $request, PayrollItem $item): JsonResponse
    {
        $this->ownSlip($request, $item);
        $note = $request->validate(['note' => ['required', 'string', 'min:3', 'max:500']])['note'];
        abort_if($item->objection_status === 'open', 422, 'لديك اعتراض مفتوح على هذا الكشف.');
        $item->forceFill(['objection' => $note, 'objection_at' => now(), 'objection_status' => 'open',
            'objection_reply' => null, 'objection_resolved_by' => null, 'objection_resolved_at' => null])->save();
        Audit::log('payroll.objection', $item, null, ['item_id' => $item->id, 'note' => $note], null, $item->branch_id);
        Notify::event('payroll.objection', ['title' => 'اعتراض على كشف راتب من '.$request->user()->name, 'body' => $note, 'link' => '/payroll/'.$item->batch_id], $item->branch_id, 'important');

        return response()->json(['item' => $this->presentItem($item->fresh())]);
    }

    public function resolveObjection(Request $request, PayrollItem $item): JsonResponse
    {
        $note = $request->validate(['note' => ['required', 'string', 'min:2', 'max:500']])['note'];

        return response()->json(['item' => $this->presentItem($this->resolveAs($request->user(), $item, $note))]);
    }

    public function resolveAs(User $actor, PayrollItem $item, ?string $note): PayrollItem
    {
        $scope = Access::scope($actor, 'payroll.manage');
        abort_unless($scope === 'all' || ($scope === 'branch' && $item->branch_id === $actor->branch_id), 403, 'ليست لديك صلاحية على رواتب هذا الفرع.');
        abort_if($item->user_id === $actor->id, 403, 'لا يمكنك الرد على اعتراضك بنفسك.');
        abort_unless($item->objection_status === 'open', 422, 'لا يوجد اعتراض مفتوح على هذا الكشف.');
        abort_unless(filled($note), 422, 'اكتب الرد على الاعتراض.');
        $item->forceFill(['objection_status' => 'resolved', 'objection_reply' => $note, 'objection_resolved_by' => $actor->id, 'objection_resolved_at' => now()])->save();
        Notify::event('payroll.objection_resolved', ['title' => 'رُدّ على اعتراضك على كشف الراتب', 'body' => $note, 'link' => '/my-pay', 'to' => [$item->user_id]], null);
        Audit::log('payroll.objection_resolved', $item, ['status' => 'open'], ['item_id' => $item->id, 'status' => 'resolved'], $note, $item->branch_id);

        return $item->fresh();
    }

    private function ownSlip(Request $request, PayrollItem $item): void
    {
        abort_unless($item->user_id === $request->user()->id, 404);
        abort_unless(in_array($item->batch?->status, ['approved', 'paid'], true), 422, 'الكشف لم يُعتمد بعد.');
    }

    // ---------------- Helpers ----------------

    /** 2026-10 → «أكتوبر 2026». */
    private function monthName(string $month): string
    {
        $names = ['يناير', 'فبراير', 'مارس', 'أبريل', 'مايو', 'يونيو', 'يوليو', 'أغسطس', 'سبتمبر', 'أكتوبر', 'نوفمبر', 'ديسمبر'];
        [$y, $m] = explode('-', $month);

        return $names[(int) $m - 1].' '.$y;
    }

    private function usedPercent(string $month, ?int $branchId): float
    {
        $own = (float) PayrollBatch::where('month', $month)->where('branch_id', $branchId)->sum('percent');
        $extra = PayrollBatch::where('branch_id', $branchId)->whereNotNull('extra_parts')->get(['extra_parts'])
            ->sum(fn ($b) => collect($b->extra_parts)->where('month', $month)->sum('percent'));

        return $own + (float) $extra;
    }

    private function allowed(Request $request, string $permission, ?int $branchId): bool
    {
        $scope = Access::scope($request->user(), $permission);

        return $scope === 'all' || ($scope === 'branch' && $branchId !== null && $branchId === $request->user()->branch_id);
    }

    private function authorizeBranch(Request $request, string $permission, ?int $branchId, bool $view = false): void
    {
        abort_unless($this->allowed($request, $permission, $branchId) || ($view && $this->allowed($request, 'payroll.manage', $branchId)), 403, 'ليست لديك صلاحية على رواتب هذا الفرع.');
    }

    private function presentSetting(PayrollSetting $s): array
    {
        return [
            'id' => $s->id, 'branch_id' => $s->branch_id, 'effective_from' => $s->effective_from?->format('Y-m-d'),
            'late_mode' => $s->late_mode, 'late_value' => (float) $s->late_value,
            'absence_mode' => $s->absence_mode, 'absence_value' => (float) $s->absence_value,
            'overtime_mode' => $s->overtime_mode, 'overtime_value' => (float) $s->overtime_value,
            'overtime_cap_hours' => $s->overtime_cap_hours,
        ];
    }

    private function presentAdjustment(PayrollAdjustment $a): array
    {
        return [
            'id' => $a->id, 'user' => $a->user?->only('id', 'name'), 'type' => $a->type, 'month' => $a->month,
            'amount' => $a->amount, 'reason' => $a->reason,
            'batch' => $a->batch ? ['id' => $a->batch->id, 'title' => $a->batch->title, 'status' => $a->batch->status] : null,
            'created_at' => $a->created_at?->toIso8601String(),
        ];
    }

    private function presentAdvance(Advance $a): array
    {
        $paid = round($a->amount - $a->remaining(), 2);

        return [
            'id' => $a->id, 'user' => $a->user?->only('id', 'name'), 'amount' => $a->amount, 'installment' => $a->installment,
            'branch_id' => $a->branch_id, 'start_month' => $a->start_month, 'reason' => $a->reason, 'paid' => $paid, 'remaining' => $a->remaining(),
            'created_at' => $a->created_at?->toIso8601String(),
        ];
    }

    private function presentBatch(PayrollBatch $b): array
    {
        return [
            'id' => $b->id, 'title' => $b->title, 'month' => $b->month, 'percent' => $b->percent, 'is_final' => $b->is_final,
            'parts' => $b->parts(), 'payment_split' => $b->payment_split ?? [],
            'branch' => $b->branch?->only('id', 'name'), 'status' => $b->status, 'total_net' => $b->total_net,
            'employees_count' => $b->employees_count,
            'created_by' => $b->relationLoaded('creator') ? $b->creator?->name : null,
            'approved_by' => $b->relationLoaded('approver') ? $b->approver?->name : null,
            'approved_at' => $b->approved_at?->toIso8601String(), 'paid_at' => $b->paid_at?->toIso8601String(),
            'calculated_at' => $b->calculated_at?->toIso8601String(), 'created_at' => $b->created_at?->toIso8601String(),
        ];
    }

    private function presentItem(PayrollItem $i): array
    {
        return [
            'id' => $i->id, 'user' => $i->user?->only('id', 'name'), 'salary_type' => $i->salary_type, 'salary_amount' => $i->salary_amount,
            'base' => $i->base, 'overtime' => $i->overtime, 'bonuses' => $i->bonuses, 'auto_deductions' => $i->auto_deductions,
            'manual_deductions' => $i->manual_deductions, 'advance_deduction' => $i->advance_deduction, 'net' => $i->net,
            'details' => $i->details, 'payment' => $i->payment,
            'acknowledged_at' => $i->acknowledged_at?->toIso8601String(),
            'objection' => $i->objection_status ? [
                'note' => $i->objection, 'at' => $i->objection_at?->toIso8601String(), 'status' => $i->objection_status,
                'reply' => $i->objection_reply, 'resolved_at' => $i->objection_resolved_at?->toIso8601String(),
            ] : null,
        ];
    }
}
