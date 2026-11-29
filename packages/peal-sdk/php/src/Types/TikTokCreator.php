<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A TikTok creator's posting settings, fresh from TikTok, which a client shows before a post as TikTok's content sharing guidelines ask.
 */
class TikTokCreator extends JsonSerializableType
{
    /**
     * @var ?string $avatarUrl The address of the creator's avatar on TikTok. Null when TikTok gives none.
     */
    #[JsonProperty('avatarUrl')]
    public ?string $avatarUrl;

    /**
     * @var bool $commentDisabled Whether comments are off in the creator's settings: show the box off, greyed.
     */
    #[JsonProperty('commentDisabled')]
    public bool $commentDisabled;

    /**
     * @var bool $duetDisabled Whether Duets are off, as on every private account. Photo posts have none.
     */
    #[JsonProperty('duetDisabled')]
    public bool $duetDisabled;

    /**
     * @var ?int $maxVideoDurationMs The longest video the creator may post, in milliseconds. Null when TikTok does not say.
     */
    #[JsonProperty('maxVideoDurationMs')]
    public ?int $maxVideoDurationMs;

    /**
     * @var string $nickname The creator's nickname, which the post goes out as.
     */
    #[JsonProperty('nickname')]
    public string $nickname;

    /**
     * @var array<value-of<TikTokPrivacyLevel>> $privacyLevels The audiences the account offers. There is no default: the creator picks one.
     */
    #[JsonProperty('privacyLevels'), ArrayType(['string'])]
    public array $privacyLevels;

    /**
     * @var bool $stitchDisabled Whether Stitches are off, as on every private account. Photo posts have none.
     */
    #[JsonProperty('stitchDisabled')]
    public bool $stitchDisabled;

    /**
     * @var string $username The creator's username on TikTok.
     */
    #[JsonProperty('username')]
    public string $username;

    /**
     * @param array{
     *   commentDisabled: bool,
     *   duetDisabled: bool,
     *   nickname: string,
     *   privacyLevels: array<value-of<TikTokPrivacyLevel>>,
     *   stitchDisabled: bool,
     *   username: string,
     *   avatarUrl?: ?string,
     *   maxVideoDurationMs?: ?int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->avatarUrl = $values['avatarUrl'] ?? null;
        $this->commentDisabled = $values['commentDisabled'];
        $this->duetDisabled = $values['duetDisabled'];
        $this->maxVideoDurationMs = $values['maxVideoDurationMs'] ?? null;
        $this->nickname = $values['nickname'];
        $this->privacyLevels = $values['privacyLevels'];
        $this->stitchDisabled = $values['stitchDisabled'];
        $this->username = $values['username'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
