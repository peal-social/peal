<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * How a post goes out on an X account. Who may reply, the community and the sharing go with a thread's first post. Scheduling needs none of them; `shareWithFollowers` needs `communityId`.
 */
class XOptions extends JsonSerializableType
{
    /**
     * @var ?string $communityId The id of the community the post goes to, as X gives it: digits.
     */
    #[JsonProperty('communityId')]
    public ?string $communityId;

    /**
     * @var ?bool $madeWithAi Discloses AI-generated media, on each part with media. False when left out.
     */
    #[JsonProperty('madeWithAi')]
    public ?bool $madeWithAi;

    /**
     * @var ?bool $paidPartnership Labels every part of the post as a paid promotion. False when left out.
     */
    #[JsonProperty('paidPartnership')]
    public ?bool $paidPartnership;

    /**
     * @var ?value-of<XReplySettings> $replySettings Who may reply to the post besides its author. Everyone when left out.
     */
    #[JsonProperty('replySettings')]
    public ?string $replySettings;

    /**
     * @var ?bool $shareWithFollowers Shows a community post on the followers' timelines too. Needs `communityId`. False when left out.
     */
    #[JsonProperty('shareWithFollowers')]
    public ?bool $shareWithFollowers;

    /**
     * @param array{
     *   communityId?: ?string,
     *   madeWithAi?: ?bool,
     *   paidPartnership?: ?bool,
     *   replySettings?: ?value-of<XReplySettings>,
     *   shareWithFollowers?: ?bool,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->communityId = $values['communityId'] ?? null;
        $this->madeWithAi = $values['madeWithAi'] ?? null;
        $this->paidPartnership = $values['paidPartnership'] ?? null;
        $this->replySettings = $values['replySettings'] ?? null;
        $this->shareWithFollowers = $values['shareWithFollowers'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
