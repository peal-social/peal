<?php

namespace Peal\Articles\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\ArticleStateName;

class ListArticlesRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor The `nextCursor` of the previous page, for the next one. Left out, the first page.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many articles to answer, from 1 to 100. 50 when left out.
     */
    public ?string $limit;

    /**
     * @var ?value-of<ArticleStateName> $status Only the articles in this state. Left out, all of them.
     */
    public ?string $status;

    /**
     * @param array{
     *   cursor?: ?string,
     *   limit?: ?string,
     *   status?: ?value-of<ArticleStateName>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->status = $values['status'] ?? null;
    }
}
