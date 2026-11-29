<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

class UploadTargetSingle extends JsonSerializableType
{
    /**
     * @var DateTime $expiresAt Until when the request can start, in UTC (ISO 8601): ten minutes after the upload was created.
     */
    #[JsonProperty('expiresAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $expiresAt;

    /**
     * @var SignedRequest $request The one PUT that sends the whole file.
     */
    #[JsonProperty('request')]
    public SignedRequest $request;

    /**
     * @param array{
     *   expiresAt: DateTime,
     *   request: SignedRequest,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->expiresAt = $values['expiresAt'];
        $this->request = $values['request'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
