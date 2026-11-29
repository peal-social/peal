<?php

namespace Peal\Channels\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\SitePlatform;

class ConnectSite extends JsonSerializableType
{
    /**
     * @var string $address The site's address as a visitor types it: its home page, on HTTPS. 2048 characters at most.
     */
    #[JsonProperty('address')]
    public string $address;

    /**
     * @var string $applicationPassword An application password made for Peal on the user's profile page, 200 characters at most. Peal keeps it encrypted and never shows it again.
     */
    #[JsonProperty('applicationPassword')]
    public string $applicationPassword;

    /**
     * @var value-of<SitePlatform> $platform The kind of website: `wordpress`.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var string $userName The login name of the user Peal publishes as, 200 characters at most.
     */
    #[JsonProperty('userName')]
    public string $userName;

    /**
     * @param array{
     *   address: string,
     *   applicationPassword: string,
     *   platform: value-of<SitePlatform>,
     *   userName: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->address = $values['address'];
        $this->applicationPassword = $values['applicationPassword'];
        $this->platform = $values['platform'];
        $this->userName = $values['userName'];
    }
}
