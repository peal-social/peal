<?php

namespace Peal\Types;

use Peal\Core\Json\JsonSerializableType;
use Exception;

/**
 * Something a post was made without, or will meet, which its request should know of. `channelsDropped`: channels of a set it named are no longer connected, so it goes to the set's other channels only. `queueChannelsDropped`: added to a queue without naming channels, it goes to the queue's, and these are no longer connected. `xNotBilled`: on a server that bills, its channels on X, billed at X's rates, that the billing account cannot pay for now; the post is made all the same, and they fail when due, with nothing sent, unless that changes. Only `posts.validate` answers `xNotBilled`.
 */
class PostWarning extends JsonSerializableType
{
    /**
     * @var (
     *    'channelsDropped'
     *   |'queueChannelsDropped'
     *   |'xNotBilled'
     *   |'_unknown'
     * ) $type
     */
    public readonly string $type;

    /**
     * @var (
     *    PostWarningChannelsDropped
     *   |PostWarningQueueChannelsDropped
     *   |PostWarningXNotBilled
     *   |mixed
     * ) $value
     */
    public readonly mixed $value;

    /**
     * @param array{
     *   type: (
     *    'channelsDropped'
     *   |'queueChannelsDropped'
     *   |'xNotBilled'
     *   |'_unknown'
     * ),
     *   value: (
     *    PostWarningChannelsDropped
     *   |PostWarningQueueChannelsDropped
     *   |PostWarningXNotBilled
     *   |mixed
     * ),
     * } $values
     */
    private function __construct(
        array $values,
    ) {
        $this->type = $values['type'];
        $this->value = $values['value'];
    }

    /**
     * @param PostWarningChannelsDropped $channelsDropped
     * @return PostWarning
     */
    public static function channelsDropped(PostWarningChannelsDropped $channelsDropped): PostWarning
    {
        return new PostWarning([
            'type' => 'channelsDropped',
            'value' => $channelsDropped,
        ]);
    }

    /**
     * @param PostWarningQueueChannelsDropped $queueChannelsDropped
     * @return PostWarning
     */
    public static function queueChannelsDropped(PostWarningQueueChannelsDropped $queueChannelsDropped): PostWarning
    {
        return new PostWarning([
            'type' => 'queueChannelsDropped',
            'value' => $queueChannelsDropped,
        ]);
    }

    /**
     * @param PostWarningXNotBilled $xNotBilled
     * @return PostWarning
     */
    public static function xNotBilled(PostWarningXNotBilled $xNotBilled): PostWarning
    {
        return new PostWarning([
            'type' => 'xNotBilled',
            'value' => $xNotBilled,
        ]);
    }

    /**
     * @return bool
     */
    public function isChannelsDropped(): bool
    {
        return $this->value instanceof PostWarningChannelsDropped && $this->type === 'channelsDropped';
    }

    /**
     * @return PostWarningChannelsDropped
     */
    public function asChannelsDropped(): PostWarningChannelsDropped
    {
        if (!($this->value instanceof PostWarningChannelsDropped && $this->type === 'channelsDropped')) {
            throw new Exception(
                "Expected channelsDropped; got " . $this->type . " with value of type " . get_debug_type($this->value),
            );
        }

        return $this->value;
    }

    /**
     * @return bool
     */
    public function isQueueChannelsDropped(): bool
    {
        return $this->value instanceof PostWarningQueueChannelsDropped && $this->type === 'queueChannelsDropped';
    }

    /**
     * @return PostWarningQueueChannelsDropped
     */
    public function asQueueChannelsDropped(): PostWarningQueueChannelsDropped
    {
        if (!($this->value instanceof PostWarningQueueChannelsDropped && $this->type === 'queueChannelsDropped')) {
            throw new Exception(
                "Expected queueChannelsDropped; got " . $this->type . " with value of type " . get_debug_type($this->value),
            );
        }

        return $this->value;
    }

    /**
     * @return bool
     */
    public function isXNotBilled(): bool
    {
        return $this->value instanceof PostWarningXNotBilled && $this->type === 'xNotBilled';
    }

    /**
     * @return PostWarningXNotBilled
     */
    public function asXNotBilled(): PostWarningXNotBilled
    {
        if (!($this->value instanceof PostWarningXNotBilled && $this->type === 'xNotBilled')) {
            throw new Exception(
                "Expected xNotBilled; got " . $this->type . " with value of type " . get_debug_type($this->value),
            );
        }

        return $this->value;
    }

    /**
     * @return string
     */
    public function __toString(): string
    {
        return $this->toJson();
    }

    /**
     * @return array<mixed>
     */
    public function jsonSerialize(): array
    {
        $result = [];
        $result['_tag'] = $this->type;

        $base = parent::jsonSerialize();
        $result = array_merge($base, $result);

        switch ($this->type) {
            case 'channelsDropped':
                $value = $this->asChannelsDropped()->jsonSerialize();
                $result = array_merge($value, $result);
                break;
            case 'queueChannelsDropped':
                $value = $this->asQueueChannelsDropped()->jsonSerialize();
                $result = array_merge($value, $result);
                break;
            case 'xNotBilled':
                $value = $this->asXNotBilled()->jsonSerialize();
                $result = array_merge($value, $result);
                break;
            case '_unknown':
            default:
                if (is_null($this->value)) {
                    break;
                }
                if ($this->value instanceof JsonSerializableType) {
                    $value = $this->value->jsonSerialize();
                    $result = array_merge($value, $result);
                } elseif (is_array($this->value)) {
                    $result = array_merge($this->value, $result);
                }
        }

        return $result;
    }

    /**
     * @param array<string, mixed> $data
     */
    public static function jsonDeserialize(array $data): static
    {
        $args = [];
        if (!array_key_exists('_tag', $data)) {
            throw new Exception(
                "JSON data is missing property '_tag'",
            );
        }
        $type = $data['_tag'];
        if (!(is_string($type))) {
            throw new Exception(
                "Expected property 'type' in JSON data to be string, instead received " . get_debug_type($data['_tag']),
            );
        }

        $args['type'] = $type;
        switch ($type) {
            case 'channelsDropped':
                $args['value'] = PostWarningChannelsDropped::jsonDeserialize($data);
                break;
            case 'queueChannelsDropped':
                $args['value'] = PostWarningQueueChannelsDropped::jsonDeserialize($data);
                break;
            case 'xNotBilled':
                $args['value'] = PostWarningXNotBilled::jsonDeserialize($data);
                break;
            case '_unknown':
            default:
                $args['type'] = '_unknown';
                $args['value'] = $data;
        }

        // @phpstan-ignore-next-line
        return new static($args);
    }
}
