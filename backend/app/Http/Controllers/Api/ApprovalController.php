<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\PayrollBatch;
use App\Models\PayrollItem;
use App\Models\User;
use App\Support\Access;
use Carbon\CarbonImmutable;
use Illuminate\Database\Query\Builder;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * One inbox for everything waiting on the current person's decision, by their own permissions:
 * leaves and permissions, self-service requests, payslip objections and pay batches to approve.
 * Deciding here hands over to each one's existing logic; nothing about who decides changes.
 */
class ApprovalController extends Controller
{
    private const LEAVE_TITLES = ['annual' => 'إجازة سنوية', 'sick' => 'إجازة مرضية', 'other' => 'إجازة', 'permission' => 'إذن'];

    private const VERBS = ['approved' => 'approve', 'rejected' => 'reject', 'escalated' => 'escalate'];

    public function index(Request $request): JsonResponse
    {
        $actor = $request->user();
        $items = collect();

        // Leaves and permissions.
        $decide = Access::scope($actor, 'leaves.decide');
        $final = Access::scope($actor, 'leaves.final');
        if (in_array($decide, ['branch', 'all'], true) || in_array($final, ['branch', 'all'], true)) {
            $leaves = DB::table('leave_requests as l')->join('users as u', 'u.id', '=', 'l.user_id')->leftJoin('branches as b', 'b.id', '=', 'l.branch_id')
                ->leftJoin('leave_types as t', 't.id', '=', 'l.leave_type_id')
                ->where('l.user_id', '!=', $actor->id)
                ->where(function ($q) use ($decide, $final, $actor) {
                    $q->where(fn ($w) => $this->scoped($w->where('l.status', 'pending'), $decide, $actor, 'l.branch_id'))
                        ->orWhere(fn ($w) => $this->scoped($w->where('l.status', 'escalated'), $final, $actor, 'l.branch_id'));
                })
                ->select('l.*', 'u.name', 'b.name as branch_name', 't.name as type_name')
                ->selectSub(DB::table('leave_days')->selectRaw('count(*)')->whereColumn('request_id', 'l.id'), 'days')
                ->orderBy('l.id')->limit(200)->get();
            foreach ($leaves as $l) {
                $can = array_values(array_filter(array_map(fn ($a) => self::VERBS[$a] ?? null, LeaveController::actionsFor($actor, $l))));
                $title = $l->kind === 'permission' ? 'إذن' : 'إجازة '.($l->type_name ?? (self::LEAVE_TITLES[$l->kind] ?? ''));
                $items->push($this->item('leave', $l->id, trim($title), $l->user_id, $l->name, $l->branch_id, $l->branch_name, $l->created_at,
                    $l->kind === 'permission' ? $l->starts.' '.self::clock12($l->from_time).' – '.self::clock12($l->to_time) : $l->starts.' → '.$l->ends.' ('.$l->days.' يوم)',
                    $can, '/employees/'.$l->user_id, $this->leavePreview($l)));
            }
        }

        // Self-service requests: attendance ones by attendance.manage, letters by employees.manage.
        $attendance = Access::scope($actor, 'attendance.manage');
        $employees = Access::scope($actor, 'employees.manage');
        $payroll = Access::scope($actor, 'payroll.manage');
        $requests = DB::table('employee_requests as r')->join('users as u', 'u.id', '=', 'r.user_id')->leftJoin('branches as b', 'b.id', '=', 'r.branch_id')
            ->where('r.status', 'pending')->where('r.user_id', '!=', $actor->id)
            ->where(function ($q) use ($attendance, $employees, $payroll, $actor) {
                $q->where(fn ($w) => $this->scoped($w->whereIn('r.kind', ['overtime', 'attendance_fix']), $attendance, $actor, 'r.branch_id'))
                    ->orWhere(fn ($w) => $this->scoped($w->whereIn('r.kind', ['salary_certificate', 'employment_letter', 'complaint']), $employees, $actor, 'r.branch_id'))
                    ->orWhere(fn ($w) => $this->scoped($w->where('r.kind', 'advance'), $payroll, $actor, 'r.branch_id'));
            })->orderBy('r.id')->limit(200)->get(['r.*', 'u.name', 'b.name as branch_name']);
        foreach ($requests as $r) {
            $p = json_decode($r->payload, true);
            $summary = match ($r->kind) {
                'overtime' => $p['date'].': '.$p['minutes'].' دقيقة',
                'attendance_fix' => $p['date'].': '.trim(($p['check_in'] ?? '').' – '.($p['check_out'] ?? ''), ' –'),
                'complaint' => $p['subject'] ?? '',
                'advance' => ($p['amount'] ?? '').' شيكل'.(! empty($p['installments']) ? ' على '.$p['installments'].' أقساط' : '').' · '.($p['reason'] ?? ''),
                default => $p['purpose'] ?? ($p['addressee'] ?? ''),
            };
            $items->push($this->item('request', $r->id, EmployeeRequestController::KINDS[$r->kind], $r->user_id, $r->name, $r->branch_id, $r->branch_name, $r->created_at,
                $summary, ['approve', 'reject'], $this->requestLink($r), $this->requestPreview($r, $p)));
        }

        // Payslip objections, for whoever runs payroll in that branch.
        $manage = Access::scope($actor, 'payroll.manage');
        if (in_array($manage, ['branch', 'all'], true)) {
            PayrollItem::where('objection_status', 'open')->where('user_id', '!=', $actor->id)
                ->when($manage === 'branch', fn ($q) => $q->where('branch_id', $actor->branch_id))
                ->with('user:id,name', 'batch:id,title,month')->leftJoin('branches as b', 'b.id', '=', 'payroll_items.branch_id')
                ->orderBy('objection_at')->limit(200)->get(['payroll_items.*', 'b.name as branch_name'])
                ->each(fn (PayrollItem $i) => $items->push($this->item('payslip_objection', $i->id, 'اعتراض على كشف راتب '.$i->batch?->month,
                    $i->user_id, $i->user?->name, $i->branch_id, $i->branch_name, $i->objection_at, $i->objection, ['resolve'], '/payroll/'.$i->batch_id.'/people/'.$i->user_id,
                    ['approve' => ['يُغلق الاعتراض ويصل ردّك للموظف.', 'إن كان الاعتراض في محله، عدّل بنود الموظف من صفحته في الدفعة قبل الإغلاق.']])));
        }

        // Pay batches waiting for approval.
        $approve = Access::scope($actor, 'payroll.approve');
        if (in_array($approve, ['branch', 'all'], true)) {
            PayrollBatch::where('status', 'draft')->when($approve === 'branch', fn ($q) => $q->where('branch_id', $actor->branch_id))
                ->with('branch:id,name')->orderBy('id')->limit(100)->get()
                ->each(fn (PayrollBatch $b) => $items->push($this->item('payroll_batch', $b->id, 'دفعة رواتب: '.$b->title, null, null, $b->branch_id, $b->branch?->name,
                    $b->created_at, $b->employees_count.' موظف، الصافي '.$b->total_net, ['approve'], '/payroll/'.$b->id,
                    ['approve' => ['تُعتمد الدفعة ولا يعود تعديل بنودها ممكناً.', 'يرى '.$b->employees_count.' موظف كشوفهم، بصافي إجمالي '.$b->total_net.' شيكل.', 'تجهز كشوف التحويل لكل طريقة صرف.']])));
        }

        $items = $items->sortBy('created_at')->values();

        return response()->json(['items' => $items, 'count' => $items->count()]);
    }

    public function decide(Request $request, string $type, int $id): JsonResponse
    {
        $actor = $request->user();
        $data = $request->validate([
            'decision' => ['required', Rule::in(['approve', 'reject', 'escalate', 'resolve'])],
            'note' => ['nullable', 'string', 'max:500'],
        ]);
        $note = $data['note'] ?? null;
        switch ($type) {
            case 'leave':
                abort_unless(in_array($data['decision'], ['approve', 'reject', 'escalate'], true), 422, 'قرار غير صالح.');
                app(LeaveController::class)->decideAs($actor, $id, array_flip(self::VERBS)[$data['decision']], $note);
                break;
            case 'request':
                abort_unless(in_array($data['decision'], ['approve', 'reject'], true), 422, 'قرار غير صالح.');
                app(EmployeeRequestController::class)->decideAs($actor, $id, $data['decision'], $note);
                break;
            case 'payslip_objection':
                abort_unless($data['decision'] === 'resolve', 422, 'قرار غير صالح.');
                app(PayrollController::class)->resolveAs($actor, PayrollItem::findOrFail($id), $note);
                break;
            case 'payroll_batch':
                abort_unless($data['decision'] === 'approve', 422, 'قرار غير صالح.');
                $sub = Request::create('/', 'POST');
                $sub->setUserResolver(fn () => $actor);
                app(PayrollController::class)->approve($sub, PayrollBatch::findOrFail($id));
                break;
            default:
                abort(404);
        }

        return response()->json(['ok' => true]);
    }

    /** 13:30 → «1:30 م», 09:05 → «9:05 ص» (12-hour clock, as everywhere on screen). */
    public static function clock12(?string $time): string
    {
        if (! $time) {
            return '';
        }
        [$h, $m] = array_map('intval', explode(':', $time));

        return (($h % 12) ?: 12).':'.sprintf('%02d', $m).' '.($h < 12 ? 'ص' : 'م');
    }

    private function scoped(Builder $query, ?string $scope, User $actor, string $column): Builder
    {
        return match ($scope) {
            'all' => $query,
            'branch' => $query->where($column, $actor->branch_id),
            default => $query->whereRaw('1 = 0'),
        };
    }

    /** What approving a leave does: the days it records and the balance left after it. */
    private function leavePreview(object $l): array
    {
        if ($l->kind === 'permission') {
            return ['approve' => ['يُسجَّل الإذن في حضور يوم '.$l->starts.' فلا يُحسب تأخيراً أو خروجاً مبكراً.'], 'reject' => ['يبقى اليوم يوم عمل عادياً.']];
        }
        $lines = ['تُسجَّل '.$l->days.' يوم إجازة في حضور الموظف من '.$l->starts.' إلى '.$l->ends.'.'];
        $book = app(\App\Services\LeaveBook::class);
        $type = $book->typeFor($l->kind, $l->leave_type_id);
        if ($type?->deducts_balance) {
            $year = (int) substr($l->starts, 0, 4);
            $allowance = $book->entitlement($l->user_id, $type->id, $year);
            if ($allowance === null) {
                $lines[] = 'لم يُحدَّد رصيد «'.$type->name.'» لهذا الموظف لسنة '.$year.'، فحدّده من ملفه قبل الاعتماد.';
            } else {
                $used = $book->used($l->user_id, $type->id, $year);
                $left = $allowance - $used - (int) $l->days;
                $lines[] = 'الرصيد: '.($allowance - $used).' يوم متبقٍ، ويصبح '.$left.' يوم بعد الاعتماد.'.($left < 0 ? ' (الرصيد غير كافٍ)' : '');
            }
        }

        return ['approve' => $lines, 'reject' => ['لا يتغير شيء في حضور الموظف أو رصيده.']];
    }

    private function requestLink(object $r): string
    {
        return match ($r->kind) {
            'salary_certificate', 'employment_letter' => '/requests/'.$r->id.'/document',
            'advance' => '/payroll/extras?tab=advances',
            'overtime', 'attendance_fix' => '/attendance/matrix',
            default => '/employees/'.$r->user_id,
        };
    }

    /** What approving a self-service request does, in the words the decider sees before confirming. */
    private function requestPreview(object $r, ?array $p): array
    {
        $p ??= [];
        $approve = match ($r->kind) {
            'attendance_fix' => ['يُعدَّل حضور يوم '.($p['date'] ?? '').': الدخول '.(self::clock12($p['check_in'] ?? null) ?: 'كما هو').'، والخروج '.(self::clock12($p['check_out'] ?? null) ?: 'كما هو').'.', 'يُحفظ التعديل في سجل التعديلات باسمك.'],
            'overtime' => ['تُعتمد '.($p['minutes'] ?? 0).' دقيقة عمل إضافي ليوم '.($p['date'] ?? '').'.', 'تُحتسب في الراتب حسب إعدادات الرواتب.'],
            'salary_certificate' => ['تصدر شهادة الراتب باسم الموظف ويستطيع طباعتها من «طلباتي».'],
            'employment_letter' => ['تصدر شهادة العمل باسم الموظف ويستطيع طباعتها من «طلباتي».'],
            'advance' => ['يُعتمد طلب السلفة بمبلغ '.($p['amount'] ?? '').' شيكل'.(! empty($p['installments']) ? ' على '.$p['installments'].' أقساط' : '').'.', 'بعد الاعتماد سجّل السلفة من صفحة السلف لتُخصم من الرواتب القادمة.'],
            'complaint' => ['تُعلَّم الشكوى كمعالَجة ويصل ردّك للموظف.'],
            default => ['يُعتمد الطلب ويصل إشعار للموظف.'],
        };

        return ['approve' => $approve, 'reject' => ['يُرفض الطلب ويصل السبب للموظف، ولا يتغير شيء آخر.']];
    }

    private function item(string $type, int $id, string $title, ?int $userId, ?string $name, ?int $branchId, ?string $branch, $at, ?string $summary, array $can, string $link, array $preview = []): array
    {
        return [
            'type' => $type, 'id' => $id, 'title' => $title,
            'employee' => $userId ? ['id' => $userId, 'name' => $name, 'branch' => $branch] : null,
            'branch' => $branchId ? ['id' => $branchId, 'name' => $branch] : null,
            'created_at' => $at ? CarbonImmutable::parse($at)->toIso8601String() : null,
            'summary' => $summary, 'can' => $can, 'link' => $link, 'preview' => $preview,
        ];
    }
}
