using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal.Automations;

[Serializable]
public record DeleteFeedsRequest
{
    /// <summary>
    /// The feed's id, as `automations.feeds.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string FeedId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
