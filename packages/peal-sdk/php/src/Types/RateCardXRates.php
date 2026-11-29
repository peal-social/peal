<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

/**
 * X's published pay-per-use rates, in thousandths of a dollar.
 */
class RateCardXRates extends JsonSerializableType
{
    /**
     * @var int $dmCreate X's rate for sending a direct message, in thousandths of a dollar.
     */
    #[JsonProperty('dmCreate')]
    public int $dmCreate;

    /**
     * @var int $dmEventRead X's rate for reading a direct message event, in thousandths of a dollar.
     */
    #[JsonProperty('dmEventRead')]
    public int $dmEventRead;

    /**
     * @var int $ownedRead X's rate for reading the account's own data, in thousandths of a dollar.
     */
    #[JsonProperty('ownedRead')]
    public int $ownedRead;

    /**
     * @var int $postCreate X's rate for creating a post, in thousandths of a dollar.
     */
    #[JsonProperty('postCreate')]
    public int $postCreate;

    /**
     * @var int $postCreateWithUrl X's rate for creating a post with a link, in thousandths of a dollar.
     */
    #[JsonProperty('postCreateWithUrl')]
    public int $postCreateWithUrl;

    /**
     * @var int $postRead X's rate for reading a post, in thousandths of a dollar.
     */
    #[JsonProperty('postRead')]
    public int $postRead;

    /**
     * @var int $userRead X's rate for reading a user, in thousandths of a dollar.
     */
    #[JsonProperty('userRead')]
    public int $userRead;

    /**
     * @param array{
     *   dmCreate: int,
     *   dmEventRead: int,
     *   ownedRead: int,
     *   postCreate: int,
     *   postCreateWithUrl: int,
     *   postRead: int,
     *   userRead: int,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->dmCreate = $values['dmCreate'];
        $this->dmEventRead = $values['dmEventRead'];
        $this->ownedRead = $values['ownedRead'];
        $this->postCreate = $values['postCreate'];
        $this->postCreateWithUrl = $values['postCreateWithUrl'];
        $this->postRead = $values['postRead'];
        $this->userRead = $values['userRead'];
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }
}
