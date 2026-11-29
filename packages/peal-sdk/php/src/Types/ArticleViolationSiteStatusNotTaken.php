<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class ArticleViolationSiteStatusNotTaken extends JsonSerializableType
{
    /**
     * @var value-of<ArticleViolationSiteStatusNotTakenStatus> $status The `siteStatus` the site does not take.
     */
    #[JsonProperty('status')]
    public string $status;

    /**
     * @param array{
     *   status: value-of<ArticleViolationSiteStatusNotTakenStatus>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->status = $values['status'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
