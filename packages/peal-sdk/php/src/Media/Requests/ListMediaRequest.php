<?php

namespace Peal\Media\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\MediaKind;

class ListMediaRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor The `nextCursor` of the previous page, for the next one. Left out, the first page.
     */
    public ?string $cursor;

    /**
     * @var ?value-of<MediaKind> $kind Only media of this kind. Left out, every kind.
     */
    public ?string $kind;

    /**
     * @var ?string $limit How many media to answer, from 1 to 100. 30 when left out.
     */
    public ?string $limit;

    /**
     * @var ?string $q Only media whose file name or description holds this text, whatever its case: 1 to 100 characters. A file added before Peal kept names is found by its description only.
     */
    public ?string $q;

    /**
     * @param array{
     *   cursor?: ?string,
     *   kind?: ?value-of<MediaKind>,
     *   limit?: ?string,
     *   q?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->kind = $values['kind'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->q = $values['q'] ?? null;
    }
}
