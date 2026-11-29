using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record RotateSecretWebhooksRequest
{
    /// <summary>
    /// The endpoint's id, as `webhooks.list` answers it.
    /// </summary>
    [JsonIgnore]
    public required string EndpointId { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
