<?php

namespace App\Http\Controllers\Api;

use App\Models\User;
use App\Support\Access;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

class StaffActivityController
{
    public function __invoke(Request $request): JsonResponse
    {
        $actor = $request->user();
        $params = $request->validate(['employee' => ['sometimes', 'integer'], 'branch' => ['sometimes', 'integer']]);
        $employee = isset($params['employee']) ? User::findOrFail($params['employee']) : null;
        $own = $employee?->id === $actor->id;
        $scope = Access::scope($actor, 'employees.view');
        abort_unless($own || in_array($scope, ['branch', 'all'], true), 403);
        $branch = $own ? null : ($actor->role?->key === 'branch_manager' || $scope === 'branch' ? $actor->branch_id : null);
        abort_if(! $own && ($scope === 'branch' || $actor->role?->key === 'branch_manager') && ! $branch, 403);
        abort_if($employee && $branch && $employee->branch_id !== $branch, 403);
        abort_if($branch && isset($params['branch']) && $params['branch'] != $branch, 403);
        $branch ??= $params['branch'] ?? null;
        $sources = [
            ['task_events', 'actor_id', 'at', 'event', 'task'],
            ['attendance_punches', 'user_id', 'at', 'kind', 'punch'],
            ['audit_logs', 'user_id', 'created_at', 'action', 'audit'],
            ['messages', 'sender_id', 'created_at', 'kind', 'message'],
        ];
        $events = collect();
        foreach ($sources as [$table, $actorColumn, $time, $action, $kind]) {
            $q = DB::table($table.' as e')->join('users as u', 'u.id', '=', 'e.'.$actorColumn)
                ->whereNull('u.deleted_at')
                ->when($employee, fn ($q) => $q->where('u.id', $employee->id))
                ->when($branch, fn ($q) => $q->where('u.branch_id', $branch))
                ->select('u.id as user_id', 'u.name', 'e.id', "e.$time as at", "e.$action as action");
            if ($kind === 'task') {
                $q->join('tasks as t', 't.id', '=', 'e.task_id')->addSelect('t.number')
                    ->when($branch, fn ($q) => $q->where('t.branch_id', $branch));
            } elseif ($branch && in_array($kind, ['audit', 'punch'], true)) {
                $q->where('e.branch_id', $branch);
            }
            foreach ($q->orderByDesc("e.$time")->orderByDesc('e.id')->limit(40)->get() as $event) {
                $event->kind = $kind;
                $event->at = \Illuminate\Support\Carbon::parse($event->at)->toISOString();
                $events->push($event);
            }
        }

        // A task may advance through a shared link or be closed by the office.
        // Show the assignment's progress without attributing that action to the technician.
        $assigned = DB::table('task_events as e')->join('tasks as t', 't.id', '=', 'e.task_id')
            ->join('task_assignees as a', 'a.task_id', '=', 't.id')->join('users as u', 'u.id', '=', 'a.user_id')
            ->whereNull('u.deleted_at')->whereColumn('a.created_at', '<=', 'e.at')
            ->where(fn ($q) => $q->whereNull('e.actor_id')->orWhereColumn('e.actor_id', '!=', 'a.user_id'))
            ->when($employee, fn ($q) => $q->where('u.id', $employee->id))
            ->when($branch, fn ($q) => $q->where('u.branch_id', $branch)->where('t.branch_id', $branch))
            ->orderByDesc('e.at')->orderByDesc('e.id')->orderBy('u.id')->limit(40)
            ->get(['e.id', 'e.at', 'e.event as action', 't.number', 'u.id as user_id', 'u.name']);
        foreach ($assigned as $event) {
            $event->kind = 'assigned';
            $event->at = \Illuminate\Support\Carbon::parse($event->at)->toISOString();
            $events->push($event);
        }
        $work = DB::table('task_assignees as a')->join('tasks as t', 't.id', '=', 'a.task_id')->join('users as u', 'u.id', '=', 'a.user_id')
            ->whereNull('u.deleted_at')->when($employee, fn ($q) => $q->where('a.user_id', $employee->id))
            ->when($branch, fn ($q) => $q->where('t.branch_id', $branch)->where('u.branch_id', $branch));
        $today = now(config('app.business_timezone'))->startOfDay();
        $work->where(function ($q) use ($today) {
            $q->whereIn('t.status', \App\Models\Task::OPEN)->orWhere(function ($q) use ($today) {
                $q->where('t.status', 'done')->whereBetween('t.completed_at', [$today->copy()->utc(), $today->copy()->endOfDay()->utc()]);
            });
        });
        $people = $work->groupBy('u.id', 'u.name')->orderByDesc('completed')->orderBy('u.name')
            ->get(['u.id', 'u.name', DB::raw("SUM(CASE WHEN t.status='done' THEN 1 ELSE 0 END) as completed"),
                DB::raw("SUM(CASE WHEN t.status!='done' THEN 1 ELSE 0 END) as open")]);

        return response()->json(['events' => $events->sortByDesc('at')->take(40)->values(), 'people' => $people]);
    }
}
