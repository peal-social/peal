<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the ads audit trail.
 */
class AdAuditPage extends JsonSerializableType
{
    /**
     * @var array<AdAuditEntry> $entries The page's entries, newest first, 100 at most.
     */
    #[JsonProperty('entries'), ArrayType([AdAuditEntry::class])]
    public array $entries;

    /**
     * @var ?string $nextCursor Pass it as `cursor` for the next page; null on the last one.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   entries: array<AdAuditEntry>,
     *   nextCursor?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->entries = $values['entries'];
        $this->nextCursor = $values['nextCursor'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
