using global::System.Text.Json;
using global::System.Text.Json.Serialization;
using Peal.Core;

namespace Peal;

/// <summary>
/// Some words of the post's text on the channel. Leave it out for a thread about the post on that channel as a whole.
/// </summary>
[Serializable]
public record NewCommentAnchorSelection : IJsonOnDeserialized
{
    [JsonExtensionData]
    private readonly IDictionary<string, JsonElement> _extensionData =
        new Dictionary<string, JsonElement>();

    /// <summary>
    /// The words the thread is about, as the post's text on the channel holds them: 1 to 500 characters.
    /// </summary>
    [JsonPropertyName("quote")]
    public required string Quote { get; set; }

    /// <summary>
    /// Where the words start in the post's text on the channel, in UTF-16 code units from 0. The text must hold `quote` there.
    /// </summary>
    [JsonPropertyName("start")]
    public required int Start { get; set; }

    [JsonIgnore]
    public ReadOnlyAdditionalProperties AdditionalProperties { get; private set; } = new();

    void IJsonOnDeserialized.OnDeserialized() =>
        AdditionalProperties.CopyFromExtensionData(_extensionData);

    /// <inheritdoc />
    public override string ToString()
    {
        return JsonUtils.Serialize(this);
    }
}
