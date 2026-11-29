<?php

namespace Peal\Ads\Requests;

use Peal\Core\Json\JsonSerializableType;

class AuditTrailAdsRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor The `nextCursor` of the page before, for the next page.
     */
    public ?string $cursor;

    /**
     * @param array{
     *   cursor?: ?string,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
    }
}
