<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * The platforms this server can connect accounts of: those Peal has a way to connect, and whose settings the server has, such as an app registered on the platform or a Google OAuth client. Clients offer only these.
 */
class ConnectablePlatforms extends JsonSerializableType
{
    /**
     * @var array<value-of<InstagramConnection>> $instagramConnections The ways this server connects Instagram accounts, the one it prefers first. Empty when Instagram is not among `platforms`.
     */
    #[JsonProperty('instagramConnections'), ArrayType(['string'])]
    public array $instagramConnections;

    /**
     * @var array<value-of<LinkedInConnection>> $linkedinConnections What this server connects on LinkedIn: profiles, pages, or both. Empty when LinkedIn is not among `platforms`.
     */
    #[JsonProperty('linkedinConnections'), ArrayType(['string'])]
    public array $linkedinConnections;

    /**
     * @var array<value-of<Platform>> $platforms The platforms with a sign-in page, in Peal's order: start one with `channels.connect`. The chats are in `chats`.
     */
    #[JsonProperty('platforms'), ArrayType(['string'])]
    public array $platforms;

    /**
     * @var ?array<value-of<ChatPlatform>> $chats The chats this server connects, each with a secret its member pastes (`channels.connectChat`), without a sign-in page.
     */
    #[JsonProperty('chats'), ArrayType(['string'])]
    public ?array $chats;

    /**
     * @var ?array<value-of<SitePlatform>> $sites The websites this server connects: those by address, those by key, and WordPress.com when the server has its sign-in app.
     */
    #[JsonProperty('sites'), ArrayType(['string'])]
    public ?array $sites;

    /**
     * @param array{
     *   instagramConnections: array<value-of<InstagramConnection>>,
     *   linkedinConnections: array<value-of<LinkedInConnection>>,
     *   platforms: array<value-of<Platform>>,
     *   chats?: ?array<value-of<ChatPlatform>>,
     *   sites?: ?array<value-of<SitePlatform>>,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->instagramConnections = $values['instagramConnections'];
        $this->linkedinConnections = $values['linkedinConnections'];
        $this->platforms = $values['platforms'];
        $this->chats = $values['chats'] ?? null;
        $this->sites = $values['sites'] ?? null;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
