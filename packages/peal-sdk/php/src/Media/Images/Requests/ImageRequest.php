<?php

namespace Peal\Media\Images\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\ImageAspect;
use Peal\Core\Json\JsonProperty;

class ImageRequest extends JsonSerializableType
{
    /**
     * @var value-of<ImageAspect> $aspect The image's shape.
     */
    #[JsonProperty('aspect')]
    public string $aspect;

    /**
     * @var string $prompt What the image should show, as plain text, sent to the image provider as it is: 1 to 1000 characters, the status's `images.maxPromptLength` (AssistantInputRejected otherwise).
     */
    #[JsonProperty('prompt')]
    public string $prompt;

    /**
     * @param array{
     *   aspect: value-of<ImageAspect>,
     *   prompt: string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->aspect = $values['aspect'];
        $this->prompt = $values['prompt'];
    }
}
