<?php

namespace Peal\Media\Videos\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\ImageAspect;
use Peal\Core\Json\JsonProperty;

class VideoGenerationRequest extends JsonSerializableType
{
    /**
     * @var value-of<ImageAspect> $aspect The video's shape, among those the chosen provider makes (the `aspects` of its `video` offer).
     */
    #[JsonProperty('aspect')]
    public string $aspect;

    /**
     * @var ?int $durationSeconds How long the video lasts, in whole seconds, from 1 to 60 and within what the chosen provider takes (the `durations` of its `video` offer). Left out, the provider picks.
     */
    #[JsonProperty('durationSeconds')]
    public ?int $durationSeconds;

    /**
     * @var ?string $imageMediaId The id of a ready image of the media library to start the video from, for a provider that takes one (`imageInput` in its `video` offer).
     */
    #[JsonProperty('imageMediaId')]
    public ?string $imageMediaId;

    /**
     * @var string $prompt What the video should show, as plain text, sent to the provider as it is: 1 to 1000 characters (AssistantInputRejected otherwise).
     */
    #[JsonProperty('prompt')]
    public string $prompt;

    /**
     * @param array{
     *   aspect: value-of<ImageAspect>,
     *   prompt: string,
     *   durationSeconds?: ?int,
     *   imageMediaId?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->aspect = $values['aspect'];
        $this->durationSeconds = $values['durationSeconds'] ?? null;
        $this->imageMediaId = $values['imageMediaId'] ?? null;
        $this->prompt = $values['prompt'];
    }
}
