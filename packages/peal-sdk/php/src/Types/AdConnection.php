<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use DateTime;
use Peal\Core\Types\Date;

/**
 * A member's sign-in to an ad network, through which Peal reads the ad accounts it reaches. Its token is never answered.
 */
class AdConnection extends JsonSerializableType
{
    /**
     * @var value-of<AdAccess> $access Whether the network still takes the sign-in.
     */
    #[JsonProperty('access')]
    public string $access;

    /**
     * @var DateTime $createdAt When the sign-in was created, in UTC (ISO 8601).
     */
    #[JsonProperty('createdAt'), Date(Date::TYPE_DATETIME)]
    public DateTime $createdAt;

    /**
     * @var ?DateTime $expiresAt When the network said the sign-in ends, in UTC (ISO 8601); null when it gave no end.
     */
    #[JsonProperty('expiresAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $expiresAt;

    /**
     * @var ?string $grantedBy The user id of the member who signed in; null once their account is closed.
     */
    #[JsonProperty('grantedBy')]
    public ?string $grantedBy;

    /**
     * @var string $id The sign-in's id.
     */
    #[JsonProperty('id')]
    public string $id;

    /**
     * @var bool $maySpend Whether the person allowed what making and running ads takes, on a server that offers spending. Always false on Google Ads, which Peal only reads.
     */
    #[JsonProperty('maySpend')]
    public bool $maySpend;

    /**
     * @var value-of<AdNetwork> $network The ad network signed in to.
     */
    #[JsonProperty('network')]
    public string $network;

    /**
     * @param array{
     *   access: value-of<AdAccess>,
     *   createdAt: DateTime,
     *   id: string,
     *   maySpend: bool,
     *   network: value-of<AdNetwork>,
     *   expiresAt?: ?DateTime,
     *   grantedBy?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->access = $values['access'];
        $this->createdAt = $values['createdAt'];
        $this->expiresAt = $values['expiresAt'] ?? null;
        $this->grantedBy = $values['grantedBy'] ?? null;
        $this->id = $values['id'];
        $this->maySpend = $values['maySpend'];
        $this->network = $values['network'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
