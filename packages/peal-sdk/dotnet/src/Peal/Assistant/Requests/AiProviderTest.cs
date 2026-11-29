using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

[Serializable]
public record AiProviderTest
{
    /// <summary>
    /// The provider, by its name in Peal's catalogue.
    /// </summary>
    [JsonIgnore]
    public required AiProvider Provider { get; set; }

    /// <summary>
    /// The model to ask, on one line, 200 characters at most. Left out, the one the workspace's text is written with when this provider writes it, else the first Peal suggests.
    /// </summary>
    [JsonPropertyName("model")]
    public string? Model { get; set; }

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
