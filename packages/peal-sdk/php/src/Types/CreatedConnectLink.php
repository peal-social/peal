<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * A connect link just created, with the address that opens it.
 */
class CreatedConnectLink extends JsonSerializableType
{
    /**
     * @var ConnectLink $link The link, as `channels.connectLinks.get` answers it.
     */
    #[JsonProperty('link')]
    public ConnectLink $link;

    /**
     * @var string $url The address to hand to the account's owner, shown this once: it holds the link's token, of which Peal keeps only a digest.
     */
    #[JsonProperty('url')]
    public string $url;

    /**
     * @param array{
     *   link: ConnectLink,
     *   url: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->link = $values['link'];
        $this->url = $values['url'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
