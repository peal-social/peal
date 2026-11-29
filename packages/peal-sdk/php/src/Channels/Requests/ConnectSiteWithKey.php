<?php

namespace Peal\Channels\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Types\KeySitePlatform;

class ConnectSiteWithKey extends JsonSerializableType
{
    /**
     * @var string $apiKey The key the member made for Peal: a DEV API key, or a Hashnode personal access token. 200 characters at most. Peal keeps it encrypted and never shows it again.
     */
    #[JsonProperty('apiKey')]
    public string $apiKey;

    /**
     * @var value-of<KeySitePlatform> $platform The publishing platform: `devto` or `hashnode`.
     */
    #[JsonProperty('platform')]
    public string $platform;

    /**
     * @var ?string $publication Hashnode: the address of the publication to publish to, such as blog.example.com. Left out, the only publication the token's member has.
     */
    #[JsonProperty('publication')]
    public ?string $publication;

    /**
     * @param array{
     *   apiKey: string,
     *   platform: value-of<KeySitePlatform>,
     *   publication?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->apiKey = $values['apiKey'];
        $this->platform = $values['platform'];
        $this->publication = $values['publication'] ?? null;
    }
}
