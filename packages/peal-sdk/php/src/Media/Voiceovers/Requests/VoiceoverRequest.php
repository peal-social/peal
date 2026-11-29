<?php

namespace Peal\Media\Voiceovers\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Core\Json\JsonProperty;

class VoiceoverRequest extends JsonSerializableType
{
    /**
     * @var string $text What is said, as plain text, sent to the provider as it is: 1 to 4000 characters (AssistantInputRejected otherwise).
     */
    #[JsonProperty('text')]
    public string $text;

    /**
     * @var ?string $voice The voice that speaks, as the provider names it: one its `speech` offer suggests, or another it knows. One line, 200 characters at most. Left out, the provider's default voice.
     */
    #[JsonProperty('voice')]
    public ?string $voice;

    /**
     * @param array{
     *   text: string,
     *   voice?: ?string,
     * } $values
     */
    public function __construct(
        array $values,
    ) {
        $this->text = $values['text'];
        $this->voice = $values['voice'] ?? null;
    }
}
