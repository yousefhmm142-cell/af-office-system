<?php

namespace App\Http\Controllers\Api;

use App\Http\Controllers\Controller;
use Carbon\CarbonImmutable;
use Illuminate\Http\JsonResponse;
use Illuminate\Http\Request;
use Illuminate\Support\Facades\DB;

/** The person's own notices: list, unread count, mark one or all as read. */
class NotificationController extends Controller
{
    public function index(Request $request): JsonResponse
    {
        $data = $request->validate(['unread' => ['sometimes', 'boolean'], 'page' => ['sometimes', 'integer', 'min:1']]);
        $page = DB::table('notifications')->where('user_id', $request->user()->id)
            ->when($data['unread'] ?? false, fn ($q) => $q->whereNull('read_at'))
            ->orderByDesc('id')->paginate(20, ['id', 'kind', 'title', 'body', 'link', 'level', 'read_at', 'created_at']);

        return response()->json([
            'data' => collect($page->items())->map(fn ($n) => [
                'id' => $n->id, 'kind' => $n->kind, 'title' => $n->title, 'body' => $n->body, 'link' => $n->link, 'level' => $n->level,
                'read_at' => $n->read_at ? CarbonImmutable::parse($n->read_at)->toIso8601String() : null,
                'created_at' => CarbonImmutable::parse($n->created_at)->toIso8601String(),
            ]),
            'meta' => ['current_page' => $page->currentPage(), 'last_page' => $page->lastPage(), 'total' => $page->total()],
        ] + $this->counts($request->user()->id));
    }

    public function count(Request $request): JsonResponse
    {
        return response()->json($this->counts($request->user()->id));
    }

    public function read(Request $request, int $id): JsonResponse
    {
        $hit = DB::table('notifications')->where('id', $id)->where('user_id', $request->user()->id)->whereNull('read_at')->update(['read_at' => now()]);
        abort_unless($hit || DB::table('notifications')->where('id', $id)->where('user_id', $request->user()->id)->exists(), 404);

        return response()->json($this->counts($request->user()->id));
    }

    public function readAll(Request $request): JsonResponse
    {
        DB::table('notifications')->where('user_id', $request->user()->id)->whereNull('read_at')->update(['read_at' => now()]);

        return response()->json($this->counts($request->user()->id));
    }

    private function counts(int $userId): array
    {
        $row = DB::table('notifications')->where('user_id', $userId)->whereNull('read_at')
            ->selectRaw("count(*) as unread, sum(level = 'important') as important")->first();

        return ['unread' => (int) $row->unread, 'important_unread' => (int) $row->important];
    }
}
