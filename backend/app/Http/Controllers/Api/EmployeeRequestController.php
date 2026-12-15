<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\AttendanceDay;
use App\Models\User;
use App\Services\AttendanceService;
use App\Support\Access;
use App\Support\Audit;
use App\Support\Notify;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;
use Illuminate\Validation\Rule;

/**
 * Requests an employee makes for themself: extra hours, a correction of a day's attendance, a salary
 * certificate or an employment letter. Attendance ones are decided by whoever manages attendance in the
 * branch; letters by whoever manages employees. An approved correction is written like a manual edit.
 */
class EmployeeRequestController extends Controller
{
    public const KINDS = [
        'overtime' => 'طلب عمل إضافي',
        'attendance_fix' => 'طلب تصحيح حضور',
        'salary_certificate' => 'شهادة راتب',
        'employment_letter' => 'خطاب تعريف بالعمل',
        'complaint' => 'شكوى',
        'advance' => 'طلب سلفة',
    ];

    public const COMPANY = 'أبناء فارس أبو زايد';

    /** The permission that decides each kind. */
    public static function permissionFor(string $kind): string
    {
        return match (true) {
            in_array($kind, ['overtime', 'attendance_fix'], true) => 'attendance.manage',
            $kind === 'advance' => 'payroll.manage',
            default => 'employees.manage',
        };
    }

    public function index(Request $request): JsonResponse
    {
        $rows = DB::table('employee_requests as r')->leftJoin('users as d', 'd.id', '=', 'r.decided_by')
            ->where('r.user_id', $request->user()->id)->orderByDesc('r.id')->limit(100)->get(['r.*', 'd.name as decided_by_name']);

        return response()->json(['requests' => $rows->map(fn ($r) => self::present($r))]);
    }

    public function store(Request $request, AttendanceService $svc): JsonResponse
    {
        $actor = $request->user();
        abort_unless($actor->branch_id, 422, 'يلزم تحديد الفرع في ملف الموظف.');
        $kind = $request->validate(['kind' => ['required', Rule::in(array_keys(self::KINDS))]])['kind'];
        $today = $svc->now()->toDateString();
        $rules = match ($kind) {
            'overtime' => [
                'payload.date' => ['required', 'date_format:Y-m-d', 'before_or_equal:'.$today],
                'payload.minutes' => ['required', 'integer', 'between:15,720'],
                'payload.reason' => ['required', 'string', 'max:300'],
            ],
            'attendance_fix' => [
                'payload.date' => ['required', 'date_format:Y-m-d', 'before_or_equal:'.$today],
                'payload.check_in' => ['nullable', 'required_without:payload.check_out', 'date_format:H:i'],
                'payload.check_out' => ['nullable', 'date_format:H:i'],
                'payload.reason' => ['required', 'string', 'max:300'],
            ],
            'complaint' => [
                'payload.subject' => ['required', 'string', 'max:120'],
                'payload.details' => ['required', 'string', 'max:1000'],
            ],
            'advance' => [
                'payload.amount' => ['required', 'numeric', 'min:1', 'max:100000'],
                'payload.installments' => ['nullable', 'integer', 'between:1,24'],
                'payload.reason' => ['required', 'string', 'max:300'],
            ],
            default => [
                'payload.addressee' => ['nullable', 'string', 'max:120'],
                'payload.purpose' => ['nullable', 'string', 'max:200'],
            ],
        };
        $payload = $request->validate(['payload' => ['present', 'array']] + $rules)['payload'] ?? [];
        $payload = array_intersect_key($payload, array_flip(array_map(fn ($k) => substr($k, 8), array_keys($rules))));
        abort_if(DB::table('employee_requests')->where('user_id', $actor->id)->where('kind', $kind)->where('status', 'pending')
            ->when(isset($payload['date']), fn ($q) => $q->where('payload->date', $payload['date']))->exists(), 422, 'لديك طلب مماثل قيد الانتظار.');
        $id = DB::table('employee_requests')->insertGetId([
            'user_id' => $actor->id, 'branch_id' => $actor->branch_id, 'kind' => $kind, 'payload' => json_encode($payload, JSON_UNESCAPED_UNICODE),
            'status' => 'pending', 'created_at' => now(), 'updated_at' => now(),
        ]);
        Audit::log('request.created', $actor, null, ['request_id' => $id, 'kind' => $kind]);
        Notify::event('request.created', ['title' => self::KINDS[$kind].' من '.$actor->name, 'body' => $payload['date'] ?? null, 'link' => '/requests?open=request-'.$id, 'to' => Notify::hrDesk()], $actor->branch_id);

        return response()->json(['request' => self::present(DB::table('employee_requests')->find($id))], 201);
    }

    public function cancel(Request $request, int $id): JsonResponse
    {
        $row = DB::table('employee_requests')->find($id);
        abort_unless($row && $row->user_id === $request->user()->id, 404);
        abort_unless($row->status === 'pending', 422, 'لا يمكن إلغاء طلب بعد القرار عليه.');
        DB::table('employee_requests')->where('id', $id)->where('status', 'pending')->update(['status' => 'cancelled', 'updated_at' => now()]);
        Audit::log('request.cancelled', $request->user(), ['status' => 'pending'], ['request_id' => $id, 'status' => 'cancelled']);

        return response()->json(['request' => self::present(DB::table('employee_requests')->find($id))]);
    }

    public static function canDecide(User $actor, object $row): bool
    {
        return $row->status === 'pending' && $row->user_id !== $actor->id && Access::allowsBranch($actor, self::permissionFor($row->kind), $row->branch_id);
    }

    /** approve | reject. An approved attendance correction is applied through the manual edit, with its own record. */
    public function decideAs(User $actor, int $id, string $decision, ?string $note): object
    {
        DB::transaction(function () use ($actor, $id, $decision, $note) {
            $row = DB::table('employee_requests')->where('id', $id)->lockForUpdate()->first();
            abort_unless($row, 404);
            abort_unless(self::canDecide($actor, $row), 403, 'هذا الإجراء غير متاح.');
            if ($decision === 'approve' && $row->kind === 'attendance_fix') {
                $p = json_decode($row->payload, true);
                $target = User::with('role', 'employee')->findOrFail($row->user_id);
                $day = AttendanceDay::where('user_id', $target->id)->where('date', $p['date'])->first();
                $hm = fn ($t) => $t ? $t->copy()->setTimezone(config('app.business_timezone'))->format('H:i') : null;
                app(AttendanceController::class)->applyDay($actor, $target, [
                    'date' => $p['date'],
                    'check_in' => $p['check_in'] ?? $hm($day?->check_in),
                    'check_out' => $p['check_out'] ?? $hm($day?->check_out),
                    'reason' => mb_substr('طلب تصحيح رقم '.$id.': '.$p['reason'], 0, 300),
                ]);
            }
            $status = $decision === 'approve' ? 'approved' : 'rejected';
            DB::table('employee_requests')->where('id', $id)->update([
                'status' => $status, 'decided_by' => $actor->id, 'decided_at' => now(), 'note' => $note, 'updated_at' => now(),
            ]);
            Notify::event('request.decided', ['title' => self::KINDS[$row->kind].($status === 'approved' ? ': اعتُمد' : ': رُفض'),
                'body' => $note, 'link' => '/requests', 'to' => [$row->user_id]], null);
            Audit::log('request.decided', User::find($row->user_id), ['status' => 'pending'], ['request_id' => $id, 'kind' => $row->kind, 'status' => $status], $note, $row->branch_id);
        });

        return DB::table('employee_requests')->find($id);
    }

    /** What a certificate or letter prints: for its owner, or for whoever issues letters in that branch. */
    public function document(Request $request, int $id): JsonResponse
    {
        $actor = $request->user();
        $row = DB::table('employee_requests')->find($id);
        abort_unless($row && in_array($row->kind, ['salary_certificate', 'employment_letter'], true), 404);
        abort_unless($row->user_id === $actor->id || Access::allowsBranch($actor, 'employees.manage', $row->branch_id), 403, 'ليست لديك صلاحية على هذا المستند.');
        abort_unless($row->status === 'approved', 422, 'المستند يصدر بعد اعتماد الطلب.');
        $user = User::with('employee', 'branch:id,name')->findOrFail($row->user_id);
        $payload = json_decode($row->payload, true);
        $emp = $user->employee;

        return response()->json([
            'kind' => $row->kind, 'title' => self::KINDS[$row->kind],
            'company' => self::COMPANY,
            'number' => sprintf('AF-%s-%05d', substr((string) $row->decided_at, 0, 4), $row->id),
            'issued_at' => substr((string) $row->decided_at, 0, 10),
            'addressee' => $payload['addressee'] ?? null, 'purpose' => $payload['purpose'] ?? null,
            'employee' => ['name' => $user->name, 'code' => $user->username, 'job' => $emp?->job_title, 'branch' => $user->branch?->name,
                'start_date' => $emp?->hire_date?->format('Y-m-d')],
            'salary' => $row->kind === 'salary_certificate' && $emp?->salary_amount !== null
                ? ['amount' => (float) $emp->salary_amount, 'type' => $emp->salary_type] : null,
        ]);
    }

    public static function present(object $r): array
    {
        return [
            'id' => $r->id, 'kind' => $r->kind, 'title' => self::KINDS[$r->kind] ?? 'طلب', 'payload' => json_decode($r->payload, true),
            'status' => $r->status, 'note' => $r->note, 'decided_by' => $r->decided_by_name ?? null,
            'decided_at' => $r->decided_at ? \Carbon\CarbonImmutable::parse($r->decided_at)->toIso8601String() : null,
            'created_at' => \Carbon\CarbonImmutable::parse($r->created_at)->toIso8601String(),
            'has_document' => $r->status === 'approved' && in_array($r->kind, ['salary_certificate', 'employment_letter'], true),
        ];
    }
}
