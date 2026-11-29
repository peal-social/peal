<?php

namespace Peal\Channels\Requests;

use Peal\Core\Json\JsonSerializableType;
use Peal\Types\Platform;
use Peal\Types\ChannelStatusName;

class FindChannelsRequest extends JsonSerializableType
{
    /**
     * @var ?string $cursor The page to read, as the page before named it in `nextCursor`, with the same filters. Left out, the first page.
     */
    public ?string $cursor;

    /**
     * @var ?string $limit How many channels to answer, from 1 to 100. 50 when left out.
     */
    public ?string $limit;

    /**
     * @var ?value-of<Platform> $platform Only the channels of this platform.
     */
    public ?string $platform;

    /**
     * @var ?string $q Only the channels whose handle, name on the platform or name in the workspace holds this text, whatever its case. 1 to 100 characters.
     */
    public ?string $q;

    /**
     * @var ?value-of<ChannelStatusName> $status Only the channels in this status.
     */
    public ?string $status;

    /**
     * @param array{
     *   cursor?: ?string,
     *   limit?: ?string,
     *   platform?: ?value-of<Platform>,
     *   q?: ?string,
     *   status?: ?value-of<ChannelStatusName>,
     * } $values
     */
    public function __construct(
        array $values = [],
    ) {
        $this->cursor = $values['cursor'] ?? null;
        $this->limit = $values['limit'] ?? null;
        $this->platform = $values['platform'] ?? null;
        $this->q = $values['q'] ?? null;
        $this->status = $values['status'] ?? null;
    }
}
