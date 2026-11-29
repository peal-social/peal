<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A page of the workspace's boosts.
 */
class BoostPage extends JsonSerializableType
{
    /**
     * @var array<Boost> $boosts The page's boosts, newest first, 50 at most.
     */
    #[JsonProperty('boosts'), ArrayType([Boost::class])]
    public array $boosts;

    /**
     * @var ?string $nextCursor Pass it as `cursor` for the next page; null on the last one.
     */
    #[JsonProperty('nextCursor')]
    public ?string $nextCursor;

    /**
     * @param array{
     *   boosts: array<Boost>,
     *   nextCursor?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->boosts = $values['boosts'];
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
