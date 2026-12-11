<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use App\Models\Branch;
use App\Models\Role;
use App\Models\User;
use App\Support\Access;
use App\Support\Audit;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/**
 * Many employees at once, from a list read out of an Excel file: each gets an account in their branch,
 * a username made from the branch and a number, and a 6-digit first code (they choose their own on first sign-in).
 * A first pass with dry_run only checks the list and shows the usernames that would be given.
 */
class UserImportController extends Controller
{
    /** Latin short names for the branches, used at the start of their usernames. */
    private const SLUGS = [
        'غزة' => 'gaza', 'النصيرات' => 'nuseirat', 'المخيم الجديد' => 'newcamp', 'مخيم 2' => 'camp2', 'السوارحة' => 'sawarha',
        'الزوايدة' => 'zawaida', 'المغازي' => 'maghazi', 'دير البلح' => 'deir', 'البريج' => 'bureij',
    ];

    public function store(Request $request): JsonResponse
    {
        $actor = $request->user();
        abort_unless(Access::scope($actor, 'users.manage') === 'all', 403, 'استيراد الموظفين لمن يدير المستخدمين في كل الفروع.');
        $data = $request->validate([
            'dry_run' => ['required', 'boolean'],
            'rows' => ['required', 'array', 'min:1', 'max:600'],
            'rows.*.name' => ['nullable', 'string', 'max:200'],
            'rows.*.branch' => ['nullable', 'string', 'max:120'],
            'rows.*.job_title' => ['nullable', 'string', 'max:120'],
            'rows.*.phone' => ['nullable', 'string', 'max:40'],
            'rows.*.national_id' => ['nullable', 'string', 'max:40'],
            'rows.*.status' => ['nullable', 'string', 'max:40'],
        ]);

        $branches = Branch::query()->get(['id', 'name']);
        $find = function (?string $name) use ($branches): ?Branch {
            $n = self::norm($name);
            if ($n === '') return null;
            return $branches->first(fn ($b) => self::norm($b->name) === $n)
                ?? $branches->first(fn ($b) => str_contains(self::norm($b->name), $n) || str_contains($n, self::norm($b->name)));
        };
        $role = Role::where('key', Role::EMPLOYEE)->value('id');
        $taken = User::withTrashed()->pluck('username')->map(fn ($u) => mb_strtolower($u))->flip();
        $counters = [];
        $nextName = function (Branch $b) use (&$taken, &$counters): string {
            $slug = self::SLUGS[$b->name] ?? 'b'.$b->id;
            $n = $counters[$b->id] ?? 1;
            while (isset($taken["{$slug}.{$n}"])) $n++;
            $counters[$b->id] = $n + 1;
            $taken["{$slug}.{$n}"] = true;

            return "{$slug}.{$n}";
        };
        $seen = [];
        $out = [];
        $make = [];
        foreach ($data['rows'] as $i => $row) {
            $name = trim(preg_replace('/\s+/u', ' ', (string) ($row['name'] ?? '')));
            $branch = $find($row['branch'] ?? null);
            $line = ['row' => $i + 1, 'name' => $name, 'branch' => $branch?->name ?? trim((string) ($row['branch'] ?? '')), 'branch_id' => $branch?->id];
            if (mb_strlen($name) < 3) { $out[] = $line + ['status' => 'error', 'error' => 'الاسم ناقص']; continue; }
            if (! $branch) { $out[] = $line + ['status' => 'error', 'error' => 'الفرع غير معروف']; continue; }
            $key = $branch->id.'|'.self::norm($name);
            if (isset($seen[$key])) { $out[] = $line + ['status' => 'error', 'error' => 'مكرر في الملف']; continue; }
            $seen[$key] = true;
            $exists = User::where('branch_id', $branch->id)->get(['id', 'name', 'username'])->first(fn ($u) => self::norm($u->name) === self::norm($name));
            if ($exists) { $out[] = $line + ['status' => 'exists', 'username' => $exists->username]; continue; }
            $phone = preg_replace('/\D/', '', strtr((string) ($row['phone'] ?? ''), ['٠' => '0', '١' => '1', '٢' => '2', '٣' => '3', '٤' => '4', '٥' => '5', '٦' => '6', '٧' => '7', '٨' => '8', '٩' => '9']));
            $nid = preg_replace('/\D/', '', (string) ($row['national_id'] ?? ''));
            $trainee = str_contains((string) ($row['status'] ?? ''), 'متدرب');
            $username = $nextName($branch);
            $out[] = $line + ['status' => 'new', 'username' => $username, 'job_title' => trim((string) ($row['job_title'] ?? '')) ?: null, 'trainee' => $trainee];
            $make[] = [count($out) - 1, $username, $name, $branch->id, [
                'job_title' => mb_substr(trim((string) ($row['job_title'] ?? '')), 0, 60) ?: null,
                'phone' => preg_match('/^05\d{8}$/', $phone) ? $phone : null,
                'national_id' => strlen($nid) >= 5 && strlen($nid) <= 20 ? $nid : null,
                'status' => $trainee ? 'trainee' : 'active',
            ]];
        }

        if (! $data['dry_run'] && $make) {
            DB::transaction(function () use ($make, $role, &$out, $actor) {
                foreach ($make as [$index, $username, $name, $branchId, $job]) {
                    $code = str_pad((string) random_int(0, 999999), 6, '0', STR_PAD_LEFT);
                    $user = User::create(['name' => $name, 'username' => $username, 'password' => $code, 'role_id' => $role,
                        'branch_id' => $branchId, 'is_active' => true, 'must_change_password' => true, 'needs_profile_completion' => true]);
                    $user->forceFill(['handoff_code' => $code])->save();
                    if ($job['national_id'] && DB::table('employees')->where('national_id', $job['national_id'])->exists()) $job['national_id'] = null;
                    $user->employee?->update(array_filter($job, fn ($v) => $v !== null));
                    $out[$index]['status'] = 'created';
                    $out[$index]['code'] = $code;
                }
                Audit::log('users.imported', $actor, null, ['count' => count($make)]);
            });
        }

        return response()->json(['rows' => $out, 'summary' => [
            'total' => count($out),
            'new' => collect($out)->whereIn('status', ['new', 'created'])->count(),
            'exists' => collect($out)->where('status', 'exists')->count(),
            'errors' => collect($out)->where('status', 'error')->count(),
        ]]);
    }

    /** Names compared without diacritics, hamza forms, taa marbuta or extra spaces. */
    private static function norm(?string $s): string
    {
        $s = preg_replace('/[\x{064B}-\x{0652}\x{0640}]/u', '', trim((string) $s));
        $s = strtr($s, ['أ' => 'ا', 'إ' => 'ا', 'آ' => 'ا', 'ة' => 'ه', 'ى' => 'ي', 'فرع ' => '', '٠' => '0', '١' => '1', '٢' => '2', '٣' => '3', '٤' => '4', '٥' => '5', '٦' => '6', '٧' => '7', '٨' => '8', '٩' => '9']);

        return preg_replace('/\s+/u', ' ', $s);
    }
}
