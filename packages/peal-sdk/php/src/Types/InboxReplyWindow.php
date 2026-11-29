<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use DateTime;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\Date;

/**
 * Whether the platform still lets the account answer a conversation, and until when.
 */
class InboxReplyWindow extends JsonSerializableType
{
    /**
     * @var ?DateTime $closesAt Until when the account may answer, in UTC (ISO 8601): on Messenger and Instagram, 24 hours after the person's last message, less a minute. Null on Mastodon and Bluesky, which set no window.
     */
    #[JsonProperty('closesAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $closesAt;

    /**
     * @var bool $open Whether the account may answer now. A conversation nobody else wrote in is never open.
     */
    #[JsonProperty('open')]
    public bool $open;

    /**
     * @var ?DateTime $personClosesAt Until when a member signed in to Peal's web app in person may answer past `closesAt`, with Meta's Human Agent tag, in UTC (ISO 8601): 7 days after the person's last message, less a minute, on Messenger and Instagram where the server's Meta app holds that feature. An API key, an application (MCP, the command line), staff acting as a member and a rule never may. Null where there is no such window.
     */
    #[JsonProperty('personClosesAt'), Date(Date::TYPE_DATETIME)]
    public ?DateTime $personClosesAt;

    /**
     * @param array{
     *   open: bool,
     *   closesAt?: ?DateTime,
     *   personClosesAt?: ?DateTime,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->closesAt = $values['closesAt'] ?? null;
        $this->open = $values['open'];
        $this->personClosesAt = $values['personClosesAt'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
