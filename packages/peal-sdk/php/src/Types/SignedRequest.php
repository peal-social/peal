<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;
use Peal\Core\Types\ArrayType;

/**
 * A request the client sends straight to the media store, with the file's bytes as its body. Send the headers exactly as given: the store checks them.
 */
class SignedRequest extends JsonSerializableType
{
    /**
     * @var array<string, string> $headers The headers to send, by name. Send them exactly as given: the store checks them.
     */
    #[JsonProperty('headers'), ArrayType(['string' => 'string'])]
    public array $headers;

    /**
     * @var value-of<SignedRequestMethod> $method The HTTP method, always `PUT`.
     */
    #[JsonProperty('method')]
    public string $method;

    /**
     * @var string $url The signed address to send the bytes to. Keep it out of logs: anyone who holds it can upload.
     */
    #[JsonProperty('url')]
    public string $url;

    /**
     * @param array{
     *   headers: array<string, string>,
     *   method: value-of<SignedRequestMethod>,
     *   url: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->headers = $values['headers'];
        $this->method = $values['method'];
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
